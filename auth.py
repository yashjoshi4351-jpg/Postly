from fastapi.security import OAuth2PasswordBearer
from fastapi import Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from pwdlib import PasswordHash
from sqlalchemy import Select
import jwt
from typing import Annotated
from database import get_db
from datetime import datetime, UTC, timedelta
from dotenv import load_dotenv
import os           
import models
import hashlib, secrets

load_dotenv()

OAuth2_Scheme = OAuth2PasswordBearer(tokenUrl="/token")

Password_Hash = PasswordHash.recommended()

def hash_password(passward: str) -> str:
    return Password_Hash.hash(passward)

def verify_passward(plain_passward: str, hashed_passward: str) -> bool:
    return Password_Hash.verify(plain_passward, hashed_passward)

def generate_reset_token() -> str:
    return secrets.token_urlsafe(32)

def hash_reset_token(token: str):
    return hashlib.sha256(token.encode()).hexdigest()

def create_token(payload: dict, expire_time : timedelta | None = None):
    to_encode = payload.copy()
    if expire_time:
        expire = datetime.now(UTC) + expire_time
    else:
        expire = datetime.now(UTC) + timedelta(
            minutes=int(os.getenv("expire_min",30))
        )
    to_encode.update({"exp": expire})
    encode_jwt = jwt.encode(
        to_encode,
        os.getenv("secret_key"),
        algorithm=os.getenv("algorithm")
    )

    return encode_jwt

def verify_token(token: str):
    try:
        payload = jwt.decode(
            token,
            os.getenv("secret_key"),
            algorithms=[os.getenv("algorithm")],
            options={"require": ["exp","sub"]}
        )
    except jwt.InvalidTokenError:
        return None
    return payload.get("sub")

async def get_current_user(
    token: Annotated[str, Depends(OAuth2_Scheme)],
    db: Annotated[AsyncSession, Depends(get_db)]
    ):
    user_id = verify_token(token)
    if user_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Token",
            headers={"WWW.Authenticate": "Bearer"}
        )
    try:
        user_id_int = int(user_id)
    except (TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Token",
            headers={"WWW.Authenticate": "Bearer"}
        )
    result = await db.execute(Select(models.User).where(models.User.id == user_id_int))
    user = result.scalars().first()
    if  user:
        return user
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="User Not Found",
        headers={"WWW.Authenticate": "Bearer"}
    )

CurrentUser = Annotated[models.User, Depends(get_current_user)]