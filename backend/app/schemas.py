from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_serializer


class DomainCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    slug: str = Field(min_length=1, max_length=80)
    description: str = ""
    keywords: list[str] = Field(default_factory=list)
    exclude_keywords: list[str] = Field(default_factory=list)
    audience: str = ""


class DomainOut(DomainCreate):
    id: int
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)


class SourceBase(BaseModel):
    domain_id: int
    name: str
    url: str
    kind: str = "rss"
    weight: float = 1.0


class SourceCreate(SourceBase):
    watch: dict[str, Any] = Field(default_factory=dict)


class SourceOut(SourceBase):
    id: int
    is_active: bool
    last_fetched_at: datetime | None = None
    model_config = ConfigDict(from_attributes=True)


class HotspotOut(BaseModel):
    id: int
    domain_id: int
    source_id: int | None
    title: str
    url: str
    summary: str
    published_at: datetime | None
    status: str
    score: float
    score_breakdown: dict[str, Any]
    evidence: list[dict[str, Any]]
    created_at: datetime
    domain_name: str = ""
    source_name: str = ""


class AnalysisOut(BaseModel):
    id: int
    hotspot_id: int
    status: str
    result: dict[str, Any]
    created_at: datetime


class DraftOut(BaseModel):
    account_id: int | None = None
    script: str = ""
    id: int
    owner_id: int
    cover_job_id: int | None = None
    has_wechat_copy: bool = False
    analysis_id: int
    title: str
    digest: str
    content_html: str
    status: str
    style_template: str
    content_goal: str
    deai_notes: list[str]
    validation: dict[str, Any]
    created_at: datetime
    updated_at: datetime


class DraftUpdate(BaseModel):
    script: str | None = Field(None, max_length=12000)
    title: str | None = None
    digest: str | None = None
    content_html: str | None = None
    status: str | None = None
    content_goal: str | None = None
    cover_job_id: int | None = Field(None, gt=0)


class AutomationCreate(BaseModel):
    account_id: int | None = None
    content_goal: Literal["brand", "traffic", "comments", "followers", "conversion"] = "brand"
    name: str
    domain_id: int
    cron: str = "0 8 * * *"
    min_score: float = 70
    require_review: bool = True
    enabled: bool = True
    max_daily: int = Field(1, ge=1, le=50)
    generate_cover: bool = False


class AutomationOut(AutomationCreate):
    id: int
    last_run_at: datetime | None = None
    model_config = ConfigDict(from_attributes=True)


class AccountCreate(BaseModel):
    account_id: int | None = None
    platform: str = "wechat"
    name: str
    handle: str = ""
    app_id: str = ""
    app_secret: str = ""


class AccountOut(BaseModel):
    id: int
    owner_id: int
    platform: str
    name: str
    handle: str
    status: str
    config: dict[str, Any]
    metrics: dict[str, Any]
    last_synced_at: datetime | None
    created_at: datetime

    @field_serializer("config")
    def public_config(self, config: dict[str, Any]) -> dict[str, Any]:
        return {"has_app_secret": bool(config.get("app_secret"))}


class LoginRequest(BaseModel):
    email: str
    password: str


class UserOut(BaseModel):
    id: int
    email: str
    name: str
    role: str
    workspace_id: int
    model_config = ConfigDict(from_attributes=True)


class MemberCreate(BaseModel):
    email: str
    name: str
    password: str
    role: str = "member"


class ProviderCreate(BaseModel):
    name: str
    slug: str
    kind: str = "llm"
    base_url: str = ""
    api_key: str = ""
    default_model: str = ""
    enabled: bool = True
    config: dict[str, Any] = Field(default_factory=dict)


class ModelDiscovery(BaseModel):
    api_key: SecretStr = SecretStr("")


class ProviderOut(BaseModel):
    id: int
    model_options: list[str]
    has_api_key: bool
    name: str
    slug: str
    kind: str
    base_url: str
    default_model: str
    enabled: bool
    config: dict[str, Any]


class MediaGenerateRequest(BaseModel):
    asset_type: Literal["image", "video"] = "image"
    placement: Literal["cover", "body"] = "body"
    prompt: str = Field(min_length=1, max_length=4000)
    provider_id: int | None = None
    draft_id: int = Field(gt=0)


class MediaJobOut(BaseModel):
    id: int
    draft_id: int | None
    provider_id: int | None
    asset_type: str
    prompt: str
    status: str
    result_url: str
    result: dict[str, Any]
    error: str
    created_at: datetime
    completed_at: datetime | None


class MonitorCreate(BaseModel):
    account_id: int
    name: str
    interval_minutes: int = 60
    enabled: bool = True


class MonitorOut(BaseModel):
    id: int
    account_id: int
    name: str
    enabled: bool
    interval_minutes: int
    last_status: str
    last_error: str
    last_checked_at: datetime | None


class RunOut(BaseModel):
    id: int
    kind: str
    hotspot_id: int | None
    status: str
    current_step: str
    events: list[dict[str, Any]]
    error: str
    started_at: datetime
    finished_at: datetime | None
