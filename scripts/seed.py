import asyncio

from studio.db import engine, release, roles


async def seed():
    async with engine.begin() as db:
        for key in sorted(roles):
            await release(db, key)
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(seed())
