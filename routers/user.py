from fastapi import HTTPException, APIRouter, status, Depends, BackgroundTasks
from fastapi.security import OAuth2PasswordRequestForm
from auth import hash_password, CurrentUser, create_token, verify_passward, generate_reset_token, hash_reset_token
from typing import Annotated
import models
from sqlalchemy import Select, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from database import get_db
from schemas import *
from datetime import timedelta, UTC
from sqlalchemy import delete as sql_delete
from email_utils import send_password_reset_email
import os

router = APIRouter()


@router.post("/api/users", response_model=UserResponce, status_code=status.HTTP_201_CREATED)
async def create_user(user: UserCreate, db: Annotated[AsyncSession, Depends(get_db)]):
    result = await db.execute(Select(models.User).where((models.User.username) == user.username))
    existing_user = result.scalars().first()
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Username already exist"
        )
    result = await db.execute(Select(models.User).where(func.lower(models.User.email) == user.email.lower()))
    existing_email = result.scalars().first()
    if existing_email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email already exist"
        )  
    new_user = models.User(
        username = user.username,
        email = user.email.lower(),
        password_hash = hash_password(user.password)
    )
    db.add(new_user)
    await db.commit()
    await db.refresh(new_user)

    return new_user

@router.get("/api/users/{user_id}",response_model=UserResponce,status_code=status.HTTP_200_OK)
async def get_user(user_id: int, db: Annotated[AsyncSession, Depends(get_db)]):
    result = await db.execute(Select(models.User).where(models.User.id == user_id))
    user = result.scalars().first()
    if  user:
        return user
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="User Not Found"
    )

@router.post("/token", response_model = Token)
async def login_for_access_token(
    form_data: Annotated[OAuth2PasswordRequestForm, Depends()],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    result = await db.execute(Select(models.User).where(models.User.username == form_data.username))
    user = result.scalars().first()
    if not user or not verify_passward(form_data.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
            headers={"WWW.Authenticate": "Bearer"}
        )
    token = create_token(
        payload={"sub": str(user.id)},
        expire_time=timedelta(minutes=int("30"))
    )

    return Token(access_token=token, token_type="bearer")

@router.post("/api/users/forgot-password",status_code=status.HTTP_202_ACCEPTED)
async def forgot_password(
    request_data: ForgetPasswordRequest,
    background_task: BackgroundTasks,
    db: Annotated[AsyncSession, Depends(get_db)]
):
    result = await db.execute(Select(models.User).where(models.User.email == request_data.email))
    user = result.scalars().first()
    if user:
        await db.execute(
            sql_delete(models.PasswordResetToken).where(models.PasswordResetToken.user_id == user.id)
        )
        token = generate_reset_token()
        hashed_token = hash_reset_token(token)
        expire_min = datetime.now(UTC) + timedelta(minutes=60)

        reset_token = models.PasswordResetToken(
            user_id = user.id,
            token_hash = hashed_token,
            expires_at = expire_min
        )

        db.add(reset_token)
        await db.commit()
        await db.refresh(reset_token)

        background_task.add_task(
            send_password_reset_email,
            to_email=user.email,
            username=user.username,
            token=token
        )
        return {
        "message": "If an account exists with this email, you will receive password reset instructions.",
        }

@router.post("/api/users/reset-password",status_code=status.HTTP_200_OK)
async def reset_password(
    request_data: ResetPasswordRequest,
    db: Annotated[AsyncSession, Depends(get_db)]
):
    hashed_token = hash_reset_token(request_data.token)
    result = await db.execute(Select(models.PasswordResetToken).where(models.PasswordResetToken.token_hash == hashed_token))

    reset_token = result.scalars().first()
    if not reset_token:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invaild or Expired Token"
        )
    
    if reset_token.expires_at.replace(tzinfo=UTC) < datetime.now(UTC):
        await db.delete(reset_token)
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invaild or Expired Token"
        )
    
    result = await db.execute(Select(models.User).where(models.User.id == reset_token.user_id))
    user = result.scalars().first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invaild or Expired Token"
        )
    
    user.password_hash = hash_password(request_data.new_password)
    await db.execute(sql_delete(models.PasswordResetToken).where(models.PasswordResetToken.user_id == user.id))
    await db.commit()
    await db.refresh(user)
    return {
        "message": "Password reset successfully. You can now log in with your new password.",
    }

@router.patch("/me/change-password",status_code = status.HTTP_200_OK)
async def change_password(
    request_data: ChangePasswordRequest,
    current_user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)]
):
    if not verify_passward(request_data.current_password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current Password is Incorrect"
        )
    current_user.password_hash = hash_password(request_data.new_password)

    await db.execute(sql_delete(models.PasswordResetToken).where(models.PasswordResetToken.user_id == current_user.id))

    await db.commit()
    await db.refresh(current_user)
    return{"message": "Password Changed Successfully"}

@router.patch("/api/users/{user_id}", response_model=UserResponce)
async def update_user(user_id: int,current_user: CurrentUser, user_update: UserUpdate, db: Annotated[AsyncSession, Depends(get_db)]):
    if user_id != current_user.id:
            raise HTTPException(
                status_code = status.HTTP_403_FORBIDDEN,
                detail = "Not Authrised to Update this User"
            )
    result = await db.execute(Select(models.User).where(models.User.id == user_id))
    user = result.scalars().first()
    if  not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User Not Found"
        )
    if user_update.username is not None and user_update.username != user.username:
        result = await db.execute(Select(models.User).where((models.User.username) == user_update.username))
        user_db = result.scalars().first()
        if user_db:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="User Already Exist"
            )
    if user_update.email is not None and user_update.email != user.email:
        result = await db.execute(Select(models.User).where(func.lower(models.User.email) == user_update.email.lower()))
        user_db = result.scalars().first()
        if user_db:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Email Already Exist"
            )
    if user_update.username is not None:
        user.username = user_update.username
    if user_update.email is not None:
        user.email = user_update.email.lower()
    if user_update.image_file is not None:
        user.image_file = user_update.image_file

    await db.commit()
    await db.refresh(user)

    return user

@router.delete("/api/users/{user_id}",status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(user_id: int,current_user: CurrentUser, db: Annotated[AsyncSession, Depends(get_db)]):
    if user_id != current_user.id:
            raise HTTPException(
                status_code = status.HTTP_403_FORBIDDEN,
                detail = "Not Authrised to Delete this User"
            )
    result = await db.execute(Select(models.User).where(models.User.id == user_id))
    user = result.scalars().first()
    if  not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User Not Found"
        )
    await db.delete(user)
    await db.commit()

@router.get("/api/users/{user_id}/posts",response_model=list[PostResponce])
async def get_user_posts(user_id: int ,db: Annotated[AsyncSession, Depends(get_db)]):
    result = await db.execute(Select(models.User).options(selectinload(models.User.posts)).where(models.User.id == user_id))
    user = result.scalars().first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User Not Found"
        )
    result = await db.execute(Select(models.Post).options(selectinload(models.Post.author)).where(models.Post.user_id == user_id))
    posts = result.scalars().all()

    return posts