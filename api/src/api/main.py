from api.routers import computers, blocks

from fastapi import FastAPI

app = FastAPI()

app.include_router(computers.router)
app.include_router(blocks.router)