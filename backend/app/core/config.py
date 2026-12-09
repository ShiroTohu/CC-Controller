"""Application configuration management."""

from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit
from typing import Literal
from pydantic import ConfigDict, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    """Application settings."""

    # Database
    database_url: str = "sqlite:///database.db"
    database_connect_args: dict = Field(default_factory=dict)
    legacy_sqlite_path: Path | None = None

    # API
    api_v1_prefix: str = "/api/v1"
    debug: bool = False
    heartbeat_timeout: float = Field(default=20, gt=0)
    exploration_search_nodes: int = Field(default=50000, ge=100, le=1000000)
    exploration_search_seconds: float = Field(default=3, gt=0, le=60)
    exploration_cache_chunks: int = Field(default=32, ge=1, le=256)
    exploration_parallel_plans: int = Field(default=2, ge=1, le=16)
    exploration_visits_per_device: int = Field(default=0, ge=0)
    exploration_fuel_reserve: int = Field(default=20, ge=0)
    # Exact equipped item IDs for setups verified by this server's operator.
    mining_chunk_loaders: list[str] = Field(default_factory=list, max_length=32)
    public_base_url: str = "http://localhost:5173"
    secure_cookies: bool = False
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    frontend_base_url: str = ""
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

    # Opt-in OTLP/HTTP protobuf export. No collector is contacted when disabled.
    otel_enabled: bool = False
    otel_logs_enabled: bool = False
    otel_service_name: str = Field(
        default="cc-controller-backend", min_length=1, max_length=100
    )
    otel_exporter_otlp_endpoint: str = ""
    otel_exporter_otlp_headers: SecretStr = SecretStr("")
    otel_exporter_otlp_timeout: float = Field(default=5, gt=0, le=30)
    otel_traces_sampler_arg: float = Field(default=0.1, ge=0, le=1)
    otel_metric_export_interval_ms: int = Field(default=60000, ge=1000)

    @model_validator(mode="after")
    def validate_browser_connection(self):
        if self.cookie_samesite == "none" and not self.secure_cookies:
            raise ValueError("COOKIE_SAMESITE=none requires SECURE_COOKIES=true")
        if "*" in self.cors_origins:
            raise ValueError(
                "CORS_ORIGINS must list explicit trusted frontend origins, not *"
            )
        if self.frontend_base_url:
            url = urlsplit(self.frontend_base_url)
            local = url.hostname in ("localhost", "127.0.0.1", "::1")
            if (
                not url.hostname
                or url.username
                or url.password
                or url.query
                or url.fragment
                or url.path not in ("", "/")
                or (url.scheme != "https" and not (url.scheme == "http" and local))
            ):
                raise ValueError(
                    "FRONTEND_BASE_URL must be an HTTPS origin (HTTP only on loopback)"
                )
            if self.frontend_base_url.rstrip(
                "/"
            ) not in self.cors_origins and self.frontend_base_url.rstrip(
                "/"
            ) != self.public_base_url.rstrip("/"):
                raise ValueError(
                    "FRONTEND_BASE_URL must also be trusted in CORS_ORIGINS"
                )
        return self

    @model_validator(mode="after")
    def validate_otel(self):
        if self.otel_enabled:
            endpoint = urlsplit(self.otel_exporter_otlp_endpoint)
            if (
                endpoint.scheme not in ("http", "https")
                or not endpoint.hostname
                or endpoint.username
                or endpoint.password
                or endpoint.query
                or endpoint.fragment
            ):
                raise ValueError(
                    "OTEL_EXPORTER_OTLP_ENDPOINT must be an HTTP(S) base URL without credentials, query, or fragment"
                )
        return self

    # File Paths
    computers_folder_path: str = Field(
        default="computers",
        description="Path to the computers folder containing Lua files. "
        "Can be absolute or relative to project root. "
        "Defaults to 'computers' folder in project root.",
    )

    model_config = ConfigDict(env_file=".env", case_sensitive=False)

    @field_validator("mining_chunk_loaders")
    @classmethod
    def validate_mining_loaders(cls, values):
        import re

        for value in values:
            if len(value) > 100 or not re.fullmatch(r"[a-z0-9_.-]+:[a-z0-9_./-]+", value):
                raise ValueError("Mining chunk loaders must be exact namespaced item IDs")
        return values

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
