"""Main FastAPI application."""
from contextlib import asynccontextmanager
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException as StarletteHTTPException
from sqlmodel import Session, select

from app.core.config import get_settings, get_computers_folder
from app.api.v1.router import api_router
from app.core.database import create_db_and_tables, get_engine
from app.core.logging import setup_logging, get_logger
from app.core.http_security import RequestBodyLimit
from app.core.observability import LogEvent, TelemetryMiddleware, create_telemetry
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
    public = urlsplit(settings.public_base_url)
    local = public.hostname in ("localhost", "127.0.0.1", "::1")
    if public.path not in ("", "/") or public.query or public.fragment:
        raise RuntimeError("PUBLIC_BASE_URL must be a website origin without a path/query/fragment")
    if (public.scheme != "https" and not (public.scheme == "http" and local)) or public.username or public.password:
        raise RuntimeError("PUBLIC_BASE_URL must use HTTPS outside loopback development")
    if public.scheme == "https" and not settings.secure_cookies:
        raise RuntimeError("Set SECURE_COOKIES=true for HTTPS deployments")
    telemetry = create_telemetry(settings)
    app.state.telemetry = telemetry
    try:
        create_db_and_tables()

        # Reconcile computer online status - clear stale state from crashes
        with Session(get_engine()) as session:
            computers = session.exec(select(Computer)).all()
            for computer in computers:
                computer.online = False
            session.commit()
            logger.info(f"Reconciled online status for {len(computers)} computers")
        if telemetry is not None:
            telemetry.log_event(LogEvent.CONTROLLER_READY)
        yield
    finally:
        app.state.telemetry = None
        if telemetry is not None:
            await run_in_threadpool(telemetry.shutdown)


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
    allow_origins=list({*settings.cors_origins, f"{urlsplit(settings.public_base_url).scheme}://{urlsplit(settings.public_base_url).netloc}"}),
    allow_credentials=True,
    expose_headers=['X-CSRF-Token', 'Retry-After'],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(RequestBodyLimit)


@app.middleware("http")
async def private_responses(request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response

app.add_middleware(TelemetryMiddleware)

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
    try:
        computers_folder = get_computers_folder()
        install_script_path = computers_folder / "installer" / "install.lua"
        
        if not install_script_path.exists() or not install_script_path.is_file():
            logger.error(f"Installer script not found at {install_script_path}")
            raise StarletteHTTPException(status_code=404, detail="Installer script not found")
        
        return FileResponse(
            path=install_script_path,
            filename="install.lua",
            media_type="text/plain"
        )
    except FileNotFoundError as e:
        logger.error(f"Computers folder error: {e}")
        raise StarletteHTTPException(status_code=500, detail="Computers folder not configured")


@app.get("/manifest", include_in_schema=False)
def get_manifest():
    """Get manifest of all .lua files in the computers folder."""
    try:
        computers_folder = get_computers_folder()
    except FileNotFoundError as e:
        logger.error(f"Computers folder error: {e}")
        return {"files": []}
    
    files = []
    version = sha256()
    # Recursively find all .lua files
    for lua_file in sorted(computers_folder.rglob("*.lua")):
        # Get relative path from computers folder
        relative_path = lua_file.relative_to(computers_folder)
        version.update(relative_path.as_posix().encode())
        version.update(b"\0")
        version.update(lua_file.read_bytes())
        version.update(b"\0")
        
        # Exclude files in the installer folder
        parts = relative_path.parts
        if parts and parts[0] == "installer":
            continue
        
        # Strip the top-level directory from the install path
        # e.g., "main/main.lua" becomes "main.lua"
        # This keeps the repository organized but installs files at the root
        install_path = Path(*parts[1:]) if len(parts) > 1 else relative_path
        
        files.append({
            "path": str(install_path),
            "url": f"/computers/{relative_path}"
        })
    
    logger.info(f"Manifest requested: {len(files)} files found")
    return {"files": files, "version": version.hexdigest()}


@app.get('/gps-setup.lua', include_in_schema=False)
def download_gps_setup():
    """Public standalone helper, excluded from turtle controller installation."""
    return download_computer_file('installer/gps-setup.lua')


@app.get('/gps-agent.lua', include_in_schema=False)
def download_gps_agent():
    return download_computer_file('installer/gps-agent.lua')


@app.get("/computers/{file_path:path}", include_in_schema=False)
def download_computer_file(file_path: str):
    """Download a specific file from the computers folder."""
    try:
        computers_folder = get_computers_folder()
    except FileNotFoundError as e:
        logger.error(f"Computers folder error: {e}")
        raise StarletteHTTPException(status_code=500, detail="Computers folder not configured")
    
    requested_file = computers_folder / file_path
    
    # Security: Ensure the resolved path is still within computers folder
    try:
        requested_file = requested_file.resolve()
        computers_folder = computers_folder.resolve()
        if not requested_file.is_relative_to(computers_folder):
            logger.warning(f"Path traversal attempt: {file_path}")
            raise StarletteHTTPException(status_code=403, detail="Access denied")
    except Exception as e:
        logger.error(f"Error resolving path {file_path}: {e}")
        raise StarletteHTTPException(status_code=400, detail="Invalid path")
    
    # Check if file exists and is a .lua file
    if not requested_file.exists() or not requested_file.is_file():
        logger.warning(f"File not found: {file_path}")
        raise StarletteHTTPException(status_code=404, detail="File not found")
    
    if not str(requested_file).endswith(".lua"):
        logger.warning(f"Non-.lua file requested: {file_path}")
        raise StarletteHTTPException(status_code=403, detail="Only .lua files allowed")
    
    logger.info(f"Serving file: {file_path}")
    return FileResponse(
        path=requested_file,
        filename=requested_file.name,
        media_type="text/plain"
    )
