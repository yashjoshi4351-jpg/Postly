from fastapi import FastAPI, Depends
from contextlib import asynccontextmanager
from typing import Annotated
import models
from sqlalchemy import Select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from database import Base, get_db, engine
from schemas import *
from auth import CurrentUser
from dotenv import load_dotenv
from routers import user, post

from pathlib import Path
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

@asynccontextmanager
async def lifespan(_app: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield
    await engine.dispose()

load_dotenv()

app = FastAPI(lifespan=lifespan)

app.include_router(user.router, tags=["user"])
app.include_router(post.router, tags=["posts"])


@app.get("/me",response_model=UserResponce)
async def get_current_user(current_user: CurrentUser):
    return current_user


@app.get("/posts", response_model=list[PostResponce])
async def home(db: Annotated[AsyncSession, Depends(get_db)]):
    result = await db.execute(Select(models.Post).options(selectinload(models.Post.author)))
    posts = result.scalars().all()

    return posts

FRONTEND_DIR = Path(__file__).resolve().parent / "frontend"


@app.get("/reset-password", include_in_schema=False)
async def serve_reset_password():
    return FileResponse(FRONTEND_DIR / "index.html")


app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")