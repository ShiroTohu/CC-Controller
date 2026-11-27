"""Application configuration management."""

from functools import lru_cache
from pathlib import Path
from pydantic import ConfigDict, Field, field_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    """Application settings."""

    # Database
    database_url: str = "sqlite:///database.db"
    database_connect_args: dict = {"check_same_thread": False}

    # API
    api_v1_prefix: str = "/api/v1"
    debug: bool = False
    heartbeat_timeout: float = Field(default=20, gt=0)
    exploration_search_nodes: int = Field(default=50000, ge=100, le=1000000)
    exploration_search_seconds: float = Field(default=3, gt=0, le=60)
    exploration_cache_chunks: int = Field(default=32, ge=1, le=256)
    exploration_parallel_plans: int = Field(default=2, ge=1, le=16)
    exploration_visits_per_device: int = Field(default=1000000, ge=1)
    exploration_fuel_reserve: int = Field(default=20, ge=0)
    public_base_url: str = "http://localhost:5173"
    secure_cookies: bool = False
    session_ttl_seconds: int = Field(default=28800, ge=300, le=604800)
    audit_retention: int = Field(default=10000, ge=1000, le=1000000)
    oidc_issuer: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: str = ""
    oidc_allowed_algorithms: list[str] = ["RS256", "ES256"]

    # CORS
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://localhost:5174",
    ]

    # Application
    app_name: str = "ComputerCraft Controller API"
    app_version: str = "0.1.0"

    # File Paths
    computers_folder_path: str = Field(
        default="computers",
        description="Path to the computers folder containing Lua files. "
        "Can be absolute or relative to project root. "
        "Defaults to 'computers' folder in project root.",
    )

    model_config = ConfigDict(env_file=".env", case_sensitive=False)

    @field_validator("computers_folder_path", mode="before")
    @classmethod
    def set_default_computers_path(cls, v: str | None) -> str:
        """Set default computers path if not provided."""
        if not v:
            # Default to computers folder relative to project root
            return "computers"
        return v


@lru_cache()
def get_settings() -> Settings:
    """Get cached settings instance."""
    return Settings()


def get_computers_folder() -> Path:
    """
    Get the resolved computers folder path.

    Returns:
        Path: Absolute path to the computers folder

    Raises:
        FileNotFoundError: If the computers folder doesn't exist
    """
    settings = get_settings()
    computers_path = Path(settings.computers_folder_path)

    # Resolve to absolute path
    if not computers_path.is_absolute():
        # If relative, resolve from project root
        # This file is at backend/app/core/config.py, so go up 4 levels to project root
        config_file = Path(__file__)
        project_root = config_file.parent.parent.parent.parent
        computers_path = project_root / computers_path

    computers_path = computers_path.resolve()

    if not computers_path.exists():
        raise FileNotFoundError(
            f"Computers folder not found at {computers_path}. "
            f"Please set COMPUTERS_FOLDER_PATH environment variable."
        )

    if not computers_path.is_dir():
        raise NotADirectoryError(f"Computers path {computers_path} is not a directory.")

    return computers_path
