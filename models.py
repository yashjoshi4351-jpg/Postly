from __future__ import annotations
from sqlalchemy import ForeignKey, DateTime, String, Integer, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship
from datetime import datetime, UTC

from database import Base

class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    username: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    email :Mapped[str] = mapped_column(String, unique=True, nullable = False)
    password_hash: Mapped[str] = mapped_column(String, nullable=False)
    image_file: Mapped[str | None] = mapped_column(String, default=None, nullable=True)
    posts : Mapped[list[Post]] = relationship(back_populates="author", cascade="all, delete-orphan")
    reset_tokens: Mapped[list[PasswordResetToken]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan"
    )

    @property
    def image_path(self)->str:
        if self.image_file:
            return f"/media/profile_pics/{self.image_file}"
        return "/static/profile_pics/default.jpg"

class Post(Base):
    __tablename__ = "posts"
    
    id: Mapped[int] = mapped_column(Integer, primary_key=True, index = True)
    title: Mapped[str] = mapped_column(String, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable = False)
    user_id: Mapped[int] = mapped_column(Integer, ForeignKey("users.id"), index = True, ondelete="CASCADE")
    date_posted: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda:datetime.now(UTC)
    )
    author: Mapped[User] = relationship(back_populates="posts")


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index = True)
    user_id: Mapped[int] = mapped_column(Integer, ForeignKey("users.id"),   nullable=False,ondelete="CASCADE")
    token_hash: Mapped[str] =mapped_column(String(64), unique=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC)
    )
    user: Mapped[User] = relationship(back_populates="reset_tokens")