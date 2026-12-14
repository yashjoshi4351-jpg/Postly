from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker 
from sqlalchemy.orm import DeclarativeBase
from dotenv import load_dotenv
import os

load_dotenv()

database_url = os.getenv("DATABASE_URL")

engine = create_async_engine(
    database_url,
    pool_pre_ping=True,
    connect_args={
        "ssl": "require",
        "statement_cache_size": 0,
        "prepared_statement_cache_size": 0,
    },
)

sessionLocal = async_sessionmaker(
    engine,
    class_= AsyncSession, 
    expire_on_commit = False
)

class Base(DeclarativeBase):
    pass

async def get_db():
    async with sessionLocal() as db:
        yield db