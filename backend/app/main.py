"""Main FastAPI application."""
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from sqlmodel import Session, select

from app.core.config import get_settings
from app.api.v1.router import api_router
from app.core.database import create_db_and_tables, get_engine
from app.core.logging import setup_logging, get_logger
from app.models.computers import Computer
from app.websockets import computer, client
from app.exceptions.handlers import (
    http_exception_handler,
    validation_exception_handler,
    general_exception_handler
)

# Initialize settings and logging
settings = get_settings()
setup_logging()
logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Application lifespan handler.
    
    Runs on startup and shutdown.
    """
    # Startup
    create_db_and_tables()
    
    # Reconcile computer online status - clear stale state from crashes
    with Session(get_engine()) as session:
        computers = session.exec(select(Computer)).all()
        for computer in computers:
            computer.online = False
        session.commit()
        logger.info(f"Reconciled online status for {len(computers)} computers")
    
    yield
    # Shutdown (cleanup if needed)


# Create FastAPI application
app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="API for managing ComputerCraft computers and blocks",
    lifespan=lifespan,
    debug=settings.debug
)

# Add CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register exception handlers
app.add_exception_handler(StarletteHTTPException, http_exception_handler)
app.add_exception_handler(RequestValidationError, validation_exception_handler)
app.add_exception_handler(Exception, general_exception_handler)

# Include API v1 routes
app.include_router(api_router, prefix=settings.api_v1_prefix)

# Include WebSocket routes (not versioned)
app.include_router(computer.router)
app.include_router(client.router)


@app.get("/", tags=["root"])
def read_root():
    """Root endpoint - API information."""
    return {
        "name": settings.app_name,
        "version": settings.app_version,
        "status": "operational",
        "docs_url": "/docs",
        "api_v1_prefix": settings.api_v1_prefix
    }


@app.get("/install.lua", include_in_schema=False)
def download_installer():
    """Download the computer installer script."""
    # Resolve the path to install.lua relative to this file
    install_script_path = Path(__file__).parent / "api" / "v1" / "install.lua"
    return FileResponse(
        path=install_script_path,
        filename="install.lua",
        media_type="text/plain"
    )

