from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


class Domain(Base):
    __tablename__ = "domains"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True, default=1)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    name: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    slug: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    keywords: Mapped[list[str]] = mapped_column(JSON, default=list)
    exclude_keywords: Mapped[list[str]] = mapped_column(JSON, default=list)
    audience: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)

    sources: Mapped[list["Source"]] = relationship(back_populates="domain", cascade="all, delete-orphan")
    hotspots: Mapped[list["Hotspot"]] = relationship(back_populates="domain", cascade="all, delete-orphan")


class PlatformAccount(Base):
    __tablename__ = "platform_accounts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True, default=1)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    platform: Mapped[str] = mapped_column(String(40), index=True)
    name: Mapped[str] = mapped_column(String(120))
    handle: Mapped[str] = mapped_column(String(160), default="")
    status: Mapped[str] = mapped_column(String(30), default="connected")
    config: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    metrics: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)

    sources: Mapped[list["AccountMonitor"]] = relationship(
        back_populates="account", cascade="all, delete-orphan"
    )


class AccountMonitor(Base):
    __tablename__ = "account_monitors"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True, default=1)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    account_id: Mapped[int] = mapped_column(ForeignKey("platform_accounts.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    interval_minutes: Mapped[int] = mapped_column(Integer, default=60)
    last_status: Mapped[str] = mapped_column(String(30), default="pending")
    last_error: Mapped[str] = mapped_column(Text, default="")
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    config: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)

    account: Mapped[PlatformAccount] = relationship(back_populates="sources")


class Source(Base):
    __tablename__ = "sources"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True, default=1)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    domain_id: Mapped[int] = mapped_column(ForeignKey("domains.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    url: Mapped[str] = mapped_column(String(500))
    kind: Mapped[str] = mapped_column(String(30), default="rss")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    weight: Mapped[float] = mapped_column(Float, default=1.0)
    last_fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)

    domain: Mapped[Domain] = relationship(back_populates="sources")
    hotspots: Mapped[list["Hotspot"]] = relationship(back_populates="source")


class Hotspot(Base):
    __tablename__ = "hotspots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True, default=1)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    domain_id: Mapped[int] = mapped_column(ForeignKey("domains.id"), index=True)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("sources.id"), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(500))
    url: Mapped[str] = mapped_column(String(1000))
    summary: Mapped[str] = mapped_column(Text, default="")
    content: Mapped[str] = mapped_column(Text, default="")
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="new", index=True)
    score: Mapped[float] = mapped_column(Float, default=0)
    score_breakdown: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    evidence: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)

    domain: Mapped[Domain] = relationship(back_populates="hotspots")
    source: Mapped[Source | None] = relationship(back_populates="hotspots")
    analyses: Mapped[list["TopicAnalysis"]] = relationship(
        back_populates="hotspot", cascade="all, delete-orphan"
    )


class TopicAnalysis(Base):
    __tablename__ = "topic_analyses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True, default=1)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    hotspot_id: Mapped[int] = mapped_column(ForeignKey("hotspots.id"), index=True)
    status: Mapped[str] = mapped_column(String(30), default="completed")
    result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)

    hotspot: Mapped[Hotspot] = relationship(back_populates="analyses")
    drafts: Mapped[list["ArticleDraft"]] = relationship(
        back_populates="analysis", cascade="all, delete-orphan"
    )


class ArticleDraft(Base):
    __tablename__ = "article_drafts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True, default=1)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    analysis_id: Mapped[int] = mapped_column(ForeignKey("topic_analyses.id"), index=True)
    title: Mapped[str] = mapped_column(String(500))
    digest: Mapped[str] = mapped_column(Text, default="")
    content_html: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(30), default="draft", index=True)
    style_template: Mapped[str] = mapped_column(String(120), default="科技深度")
    content_goal: Mapped[str] = mapped_column(String(40), default="brand")
    deai_notes: Mapped[list[str]] = mapped_column(JSON, default=list)
    validation: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    platform_payloads: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, onupdate=now_utc)

    analysis: Mapped[TopicAnalysis] = relationship(back_populates="drafts")

    @property
    def account_id(self) -> int | None:
        return self.platform_payloads.get("account_id")

    @property
    def script(self) -> str:
        return self.platform_payloads.get("script", "")

    @property
    def cover_job_id(self) -> int | None:
        return self.platform_payloads.get("cover_job_id")

    @property
    def has_wechat_copy(self) -> bool:
        result = self.platform_payloads.get("wechat")
        return bool(result and result.get("media_id") and not result.get("mock"))


class AutomationRule(Base):
    __tablename__ = "automation_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True, default=1)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    name: Mapped[str] = mapped_column(String(120))
    domain_id: Mapped[int] = mapped_column(ForeignKey("domains.id"), index=True)
    cron: Mapped[str] = mapped_column(String(80), default="0 8 * * *")
    min_score: Mapped[float] = mapped_column(Float, default=70)
    require_review: Mapped[bool] = mapped_column(Boolean, default=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    max_daily: Mapped[int] = mapped_column(Integer, default=1)
    config: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)

    @property
    def account_id(self):
        return self.config.get("account_id")

    @property
    def content_goal(self):
        return self.config.get("content_goal", "brand")

    @property
    def generate_cover(self) -> bool:
        return bool(self.config.get("generate_cover", False))


class WorkflowRun(Base):
    __tablename__ = "workflow_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True, default=1)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    kind: Mapped[str] = mapped_column(String(60), index=True)
    hotspot_id: Mapped[int | None] = mapped_column(ForeignKey("hotspots.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="running", index=True)
    current_step: Mapped[str] = mapped_column(String(60), default="queued")
    events: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    error: Mapped[str] = mapped_column(Text, default="")
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PlatformPublication(Base):
    __tablename__ = "platform_publications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True, default=1)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    draft_id: Mapped[int] = mapped_column(ForeignKey("article_drafts.id"), index=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("platform_accounts.id"), index=True)
    external_id: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[str] = mapped_column(String(30), default="created")
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class Workspace(Base):
    __tablename__ = "workspaces"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    slug: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True)
    email: Mapped[str] = mapped_column(String(160), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120))
    role: Mapped[str] = mapped_column(String(30), default="member")
    password_hash: Mapped[str] = mapped_column(String(300))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class ModelProvider(Base):
    __tablename__ = "model_providers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    name: Mapped[str] = mapped_column(String(120))
    slug: Mapped[str] = mapped_column(String(80))
    kind: Mapped[str] = mapped_column(String(20), default="llm")
    base_url: Mapped[str] = mapped_column(String(500), default="")
    api_key: Mapped[str] = mapped_column(String(500), default="")
    default_model: Mapped[str] = mapped_column(String(160), default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    config: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)

    @property
    def model_options(self) -> list[str]:
        from .catalog import preset_models

        return self.config.get("model_options") or preset_models(self)

    @property
    def has_api_key(self) -> bool:
        return bool(self.api_key)


class MediaGenerationJob(Base):
    __tablename__ = "media_generation_jobs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, default=1)
    draft_id: Mapped[int | None] = mapped_column(ForeignKey("article_drafts.id"), nullable=True, index=True)
    provider_id: Mapped[int | None] = mapped_column(ForeignKey("model_providers.id"), nullable=True)
    asset_type: Mapped[str] = mapped_column(String(20), default="image")
    prompt: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(30), default="queued", index=True)
    result_url: Mapped[str] = mapped_column(String(1000), default="")
    result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class MediaFile(Base):
    """Keep expiring provider downloads out of job listings and article HTML."""

    __tablename__ = "media_files"

    job_id: Mapped[int] = mapped_column(ForeignKey("media_generation_jobs.id"), primary_key=True)
    mime: Mapped[str] = mapped_column(String(60))
    content: Mapped[bytes] = mapped_column(LargeBinary)
