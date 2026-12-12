from fastapi import HTTPException, APIRouter, status, Depends
from auth import CurrentUser
from typing import Annotated
import models
from sqlalchemy import Select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from database import get_db
from schemas import *


router = APIRouter()


@router.get("/posts/{post_id}", response_model=PostResponce)
async def get_post(post_id: int, db: Annotated[AsyncSession, Depends(get_db)]):
    result = await db.execute(Select(models.Post).options(selectinload(models.Post.author)).where(models.Post.id == post_id))
    post_from_db = result.scalars().first()
    if not post_from_db:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Post Not Found"
        )

    return post_from_db

@router.post("/api/posts", response_model=PostResponce, status_code=status.HTTP_201_CREATED)
async def create_post(post: PostCreate, 
                current_user: CurrentUser,
                db: Annotated[AsyncSession, Depends(get_db)]
    ):
    new_post = models.Post(
        title = post.title,
        content = post.content,
        user_id = current_user.id
    )
    db.add(new_post)
    await db.commit()
    await db.refresh(new_post,attribute_names=["author"])

    return new_post    

@router.put("/posts/{post_id}", response_model=PostResponce)
async def update_post_full(post_id: int,current_user: CurrentUser, post_update: PostUpdate, db: Annotated[AsyncSession, Depends(get_db)]):
    result = await db.execute(Select(models.Post).options(selectinload(models.Post.author)).where(models.Post.id == post_id))
    post_from_db = result.scalars().first()
    if not post_from_db:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Post Not Found"
        )
    
    if post_from_db.user_id != current_user.id:
        raise HTTPException(
            status_code = status.HTTP_403_FORBIDDEN,
            detail = "Not Authrised to Update this Post"
        )
    if post_update.title is not None:
        post_from_db.title = post_update.title
    if post_update.content is not None:
        post_from_db.content = post_update.content

    await db.commit()
    await db.refresh(post_from_db)

    return post_from_db


@router.patch("/posts/{post_id}", response_model=PostResponce)
async def update_post_partial(post_id: int, current_user: CurrentUser, post_update: PostUpdate, db: Annotated[AsyncSession, Depends(get_db)]):
    result = await db.execute(Select(models.Post).options(selectinload(models.Post.author)).where(models.Post.id == post_id))
    post_from_db = result.scalars().first()
    if not post_from_db:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Post Not Found"
        )

    if post_from_db.user_id != current_user.id:
            raise HTTPException(
                status_code = status.HTTP_403_FORBIDDEN,
                detail = "Not Authrised to Update this Post"
            )
    update_data = post_update.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(post_from_db, field, value)

    await db.commit()
    await db.refresh(post_from_db)
    
    return post_from_db


@router.delete("/posts/{post_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_post(post_id: int, current_user: CurrentUser, db: Annotated[AsyncSession, Depends(get_db)]):
    result = await db.execute(Select(models.Post).where(models.Post.id == post_id))
    post_from_db = result.scalars().first()
    if not post_from_db:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Post Not Found"
        )
    
    if post_from_db.user_id != current_user.id:
            raise HTTPException(
                status_code = status.HTTP_403_FORBIDDEN,
                detail = "Not Authrised to Delete this Post"
            )
    
    await db.delete(post_from_db)
    await db.commit()