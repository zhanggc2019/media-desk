import asyncio
import logging
from datetime import datetime, timedelta, timezone

from croniter import croniter
from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from .db import SessionLocal
from .ingest import collect
from .models import (
    AccountMonitor,
    AutomationRule,
    Hotspot,
    MediaGenerationJob,
    Source,
    WorkflowRun,
)
from .platforms import check_authorization
from .records import Plan, Watch
from .workflow import StartOptions, plan_task, run_plan

log = logging.getLogger(__name__)


def utc(value):
    if value and not value.tzinfo:
        return value.replace(tzinfo=timezone.utc)
    return value


async def tick() -> None:
    with SessionLocal() as db:
        now = datetime.now(timezone.utc)
        for monitor in list(db.scalars(select(AccountMonitor).where(AccountMonitor.enabled.is_(True)))):
            last = utc(monitor.last_checked_at)
            if not last or now - last >= timedelta(minutes=max(1, monitor.interval_minutes)):
                await check_authorization(db, monitor)
        db.commit()
        for source, watch in list(
            db.execute(
                select(Source, Watch).join(Watch, Source.id == Watch.id).where(Source.is_active.is_(True))
            )
        ):
            interval = watch.settings.get("interval", 0)
            if interval and (
                not watch.last_attempt or now - utc(watch.last_attempt) >= timedelta(minutes=interval)
            ):
                try:
                    await collect(db, source)
                except HTTPException:
                    continue
        for rule in list(db.scalars(select(AutomationRule).where(AutomationRule.enabled.is_(True)))):
            base = utc(rule.last_run_at or rule.created_at)
            if not croniter.is_valid(rule.cron) or croniter(rule.cron, base).get_next(datetime) > now:
                continue
            opted = StartOptions(
                account_id=rule.account_id,
                content_goal=rule.content_goal,
                generate_cover=rule.generate_cover,
                submit_wechat=not rule.require_review,
            )
            candidates = db.scalars(
                select(Hotspot)
                .where(
                    Hotspot.workspace_id == rule.workspace_id,
                    Hotspot.owner_id == rule.owner_id,
                    Hotspot.domain_id == rule.domain_id,
                    Hotspot.score >= rule.min_score,
                    Hotspot.status.in_(("new", "analyzed")),
                )
                .order_by(Hotspot.score.desc(), Hotspot.id.desc())
            )
            today = now.replace(hour=0, minute=0, second=0, microsecond=0)
            used = list(db.scalars(select(Plan).where(Plan.rule_key.like(f"{rule.id}:%"))))
            taken = {p.rule_key for p in used}
            remaining = rule.max_daily - sum(utc(p.created_at) >= today for p in used)
            for topic in list(candidates):
                if remaining <= 0:
                    break
                key = f"{rule.id}:{topic.id}"
                if key in taken:
                    continue
                try:
                    plan_task(db, topic, opted, rule_key=key)
                    remaining -= 1
                except (IntegrityError, HTTPException):
                    db.rollback()
            rule.last_run_at = now
            db.commit()
        due = select(Plan.id).where(Plan.scheduled_at <= now)
        db.execute(
            update(WorkflowRun)
            .where(WorkflowRun.status == "scheduled", WorkflowRun.id.in_(due))
            .values(status="queued")
        )
        db.commit()
        # Poll existing asynchronous covers only. Failed jobs never trigger a new paid request here.
        for task in db.scalars(
            select(Plan)
            .join(WorkflowRun, Plan.id == WorkflowRun.id)
            .where(
                WorkflowRun.status == "waiting",
                WorkflowRun.current_step == "cover",
                Plan.updated_at <= now - timedelta(seconds=45),
            )
        ):
            job_id = task.state.get("cover_job")
            job = db.get(MediaGenerationJob, job_id) if job_id else None
            if job and job.status in ("submitted", "completed") and task.state.get("cover_polls", 0) < 60:
                db.execute(
                    update(WorkflowRun)
                    .where(
                        WorkflowRun.id == task.id,
                        WorkflowRun.status == "waiting",
                        WorkflowRun.current_step == "cover",
                    )
                    .values(status="queued")
                )
        db.commit()
        ready = list(
            db.scalars(
                select(WorkflowRun.id)
                .join(Plan, Plan.id == WorkflowRun.id)
                .where(WorkflowRun.status == "queued")
                .order_by(WorkflowRun.id)
            )
        )
        for run_id in ready:
            await run_plan(db, run_id)


async def main() -> None:
    while True:
        try:
            await tick()
        except SQLAlchemyError:
            log.error("Database unavailable or not initialized. Retrying on next tick.")
        await asyncio.sleep(60)


if __name__ == "__main__":
    asyncio.run(main())
