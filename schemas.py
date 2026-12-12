from pydantic import BaseModel, EmailStr, ConfigDict, Field
from datetime import datetime


class UserBase(BaseModel):
    username: str
    email: EmailStr

class UserCreate(UserBase):
    password: str = Field(min_length=8)

class UserResponce(UserBase):
    model_config = ConfigDict(from_attributes=True)
    id: int
    image_file: str | None
    image_path: str | None

class UserUpdate(BaseModel):
    username: str |None = None
    email: EmailStr | None = None
    image_file: str| None = None

class PostBase(BaseModel):
    title:str
    content: str

class PostUpdate(BaseModel):
    title: str | None = None
    content: str | None = None

class PostCreate(PostBase):
    user_id: int

class PostResponce(PostBase):
    model_config = ConfigDict(from_attributes=True)
    id: int
    user_id: int
    date_posted: datetime
    author: UserResponce

class Token(BaseModel):
    access_token: str
    token_type: str

class ForgetPasswordRequest(BaseModel):
    email: EmailStr

class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str = Field(min_length=8)

class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8)