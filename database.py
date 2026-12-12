from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker 
from sqlalchemy.orm import DeclarativeBase

database_url = "sqlite+aiosqlite:///.postly"

engine = create_async_engine(
    database_url,
    connect_args={"check_same_thread": False}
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