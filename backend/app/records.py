"""Durable workflow records. Payloads contain editorial data only, never account credentials."""

from datetime import datetime
from typing import Any

from fastapi import HTTPException
from sqlalchemy import (
    JSON,
    DateTime,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
    select,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base
from .models import ArticleDraft, PlatformPublication, now_utc


class Owned:
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id"), index=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class Profile(Owned, Base):
    __tablename__ = "profile_revisions"
    __table_args__ = (UniqueConstraint("account_id", "version"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("platform_accounts.id"), index=True)
    version: Mapped[int]
    data: Mapped[dict] = mapped_column(JSON)
    origin: Mapped[str] = mapped_column(String(200))


class Watch(Owned, Base):
    __tablename__ = "source_watches"
    id: Mapped[int] = mapped_column(ForeignKey("sources.id"), primary_key=True)
    settings: Mapped[dict] = mapped_column(JSON, default=dict)
    last_attempt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str] = mapped_column(Text, default="")
    counts: Mapped[dict] = mapped_column(JSON, default=dict)


class Plan(Owned, Base):
    __tablename__ = "editorial_plans"
    id: Mapped[int] = mapped_column(ForeignKey("workflow_runs.id"), primary_key=True)
    account_id: Mapped[int | None] = mapped_column(ForeignKey("platform_accounts.id"))
    draft_id: Mapped[int | None] = mapped_column(ForeignKey("article_drafts.id"), index=True)
    analysis_id: Mapped[int | None] = mapped_column(ForeignKey("topic_analyses.id"))
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, onupdate=now_utc)
    # A rule may claim a particular topic only once even if workers overlap.
    rule_key: Mapped[str | None] = mapped_column(String(90), unique=True)
    state: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)


class Edition(Owned, Base):
    __tablename__ = "draft_editions"
    __table_args__ = (UniqueConstraint("draft_id", "number"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    draft_id: Mapped[int] = mapped_column(ForeignKey("article_drafts.id"), index=True)
    number: Mapped[int]
    label: Mapped[str] = mapped_column(String(90))
    snapshot: Mapped[dict] = mapped_column(JSON)


class Delivery(Owned, Base):
    __tablename__ = "draft_deliveries"
    __table_args__ = (UniqueConstraint("edition_id", "account_id", "platform"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    draft_id: Mapped[int] = mapped_column(ForeignKey("article_drafts.id"), index=True)
    edition_id: Mapped[int] = mapped_column(ForeignKey("draft_editions.id"))
    account_id: Mapped[int] = mapped_column(ForeignKey("platform_accounts.id"))
    platform: Mapped[str] = mapped_column(String(30), default="wechat")
    status: Mapped[str] = mapped_column(String(24), index=True)
    error: Mapped[str] = mapped_column(Text, default="")
    external_id: Mapped[str] = mapped_column(String(200), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, onupdate=now_utc)


class Release(Owned, Base):
    __tablename__ = "confirmed_articles"
    __table_args__ = (UniqueConstraint("account_id", "external_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    draft_id: Mapped[int] = mapped_column(ForeignKey("article_drafts.id"), index=True)
    edition_id: Mapped[int] = mapped_column(ForeignKey("draft_editions.id"))
    account_id: Mapped[int] = mapped_column(ForeignKey("platform_accounts.id"))
    external_id: Mapped[str] = mapped_column(String(500))
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    topic: Mapped[str] = mapped_column(String(120))
    goal: Mapped[str] = mapped_column(String(32))


class Observation(Owned, Base):
    __tablename__ = "article_observations"
    __table_args__ = (UniqueConstraint("release_id", "hours"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    release_id: Mapped[int] = mapped_column(ForeignKey("confirmed_articles.id"), index=True)
    hours: Mapped[int]
    metrics: Mapped[dict] = mapped_column(JSON)
    feedback: Mapped[str] = mapped_column(Text, default="")
    report: Mapped[dict] = mapped_column(JSON, default=dict)


def ownership(row):
    return dict(workspace_id=row.workspace_id, owner_id=row.owner_id)


def mine(model, user):
    return select(model).where(model.workspace_id == user.workspace_id, model.owner_id == user.id)


def owned(db, model, pk, user):
    row = db.scalar(mine(model, user).where(model.id == pk))
    if not row:
        raise HTTPException(404, "记录不存在")
    return row


def profile_for(db, account_id):
    latest = db.scalar(
        select(Profile).where(Profile.account_id == account_id).order_by(Profile.version.desc())
    )
    return {"version": latest.version, **latest.data} if latest else {"version": 0}


def current_edition(db, draft):
    return db.scalar(select(Edition).where(Edition.draft_id == draft.id).order_by(Edition.number.desc()))


def snapshot(db, draft, label):
    db.flush()
    fields = {
        k: getattr(draft, k)
        for k in (
            "title",
            "digest",
            "content_html",
            "cover_job_id",
            "content_goal",
            "style_template",
            "deai_notes",
            "validation",
        )
    }
    fields["script"] = draft.platform_payloads.get("script", "")
    previous = current_edition(db, draft)
    if previous and previous.snapshot == fields:
        return previous
    entry = Edition(
        **ownership(draft),
        draft_id=draft.id,
        number=previous.number + 1 if previous else 1,
        label=label,
        snapshot=fields,
    )
    db.add(entry)
    db.flush()
    return entry


def upgrade(engine, db):
    # Both supported databases used a single-column unique index in v0.2.
    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_topic_by_owner ON hotspots(workspace_id,owner_id,domain_id,url)"
            )
        )
        conn.execute(text("DROP INDEX IF EXISTS ix_hotspots_url"))
    for draft in db.scalars(
        select(ArticleDraft).where(~select(Edition.id).where(Edition.draft_id == ArticleDraft.id).exists())
    ):
        publication = db.scalar(
            select(PlatformPublication)
            .where(PlatformPublication.draft_id == draft.id)
            .order_by(PlatformPublication.id.desc())
        )
        version = snapshot(db, draft, "已有稿件")
        version.created_at = draft.updated_at
        if publication and draft.has_wechat_copy:
            # Preserve original publication time and the last local edit timestamp.
            from sqlalchemy import update

            db.execute(
                update(ArticleDraft)
                .where(ArticleDraft.id == draft.id)
                .values(
                    updated_at=draft.updated_at,
                    platform_payloads={**draft.platform_payloads, "account_id": publication.account_id},
                )
            )
            if draft.status == "wechat_draft_created":
                db.add(
                    Delivery(
                        **ownership(draft),
                        draft_id=draft.id,
                        edition_id=version.id,
                        account_id=publication.account_id,
                        status="created",
                        external_id=publication.external_id,
                        created_at=publication.created_at,
                        updated_at=publication.created_at,
                    )
                )
    db.commit()
