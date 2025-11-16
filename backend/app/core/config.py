"""Application configuration management."""
from functools import lru_cache
from pydantic import ConfigDict
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    """Application settings."""
    
    # Database
    database_url: str = "sqlite:///database.db"
    database_connect_args: dict = {"check_same_thread": False}
    
    # API
    api_v1_prefix: str = "/api/v1"
    debug: bool = False
    
    # CORS
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://localhost:8080"
    ]
    
    # Application
    app_name: str = "ComputerCraft Controller API"
    app_version: str = "0.1.0"
    
    model_config = ConfigDict(
        env_file=".env",
        case_sensitive=False
    )


@lru_cache()
def get_settings() -> Settings:
    """Get cached settings instance."""
    return Settings()

