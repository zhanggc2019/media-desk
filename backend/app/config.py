import secrets
from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Media Desk"
    environment: str = "development"
    database_url: str = "sqlite:///./media_desk.db"
    cors_origins: str = "http://localhost:5173,http://localhost:4173"
    secret_key: str = "change-me-in-production"
    fernet_key: str = ""
    llm_base_url: str = "https://api.openai.com/v1"
    llm_api_key: str = ""
    llm_model: str = "gpt-6.3-astra"
    wechat_app_id: str = ""
    wechat_app_secret: str = ""
    auth_required: bool = False
    default_admin_email: str = "admin@media.local"
    default_admin_password: str = "admin123"

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    @field_validator("secret_key")
    @classmethod
    def unique_session_secret(cls, value: str) -> str:
        if value in {"", "change-me-in-production", "change-this-secret"}:
            return secrets.token_urlsafe(48)
        return value

    @property
    def cors_origin_list(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
