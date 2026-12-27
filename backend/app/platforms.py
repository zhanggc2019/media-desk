from datetime import datetime, timezone
from typing import Any, Protocol

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .media import draft_media, resolved_file
from .models import (
    AccountMonitor,
    ArticleDraft,
    PlatformAccount,
    PlatformPublication,
)
from .wechat import WeChatAdapter


class PlatformAdapter(Protocol):
    platform: str

    async def create_draft(
        self,
        account: dict[str, Any],
        title: str,
        digest: str,
        content_html: str,
        *,
        cover: bytes | None = None,
        images: dict[int, bytes] | None = None,
    ) -> dict[str, Any]: ...


def get_platform_adapter(platform: str) -> PlatformAdapter:
    if platform == "wechat":
        return WeChatAdapter()
    raise ValueError(f"暂不支持平台 {platform}")


async def check_authorization(db: Session, monitor: AccountMonitor) -> None:
    account = db.scalar(
        select(PlatformAccount).where(
            PlatformAccount.id == monitor.account_id,
            PlatformAccount.workspace_id == monitor.workspace_id,
            PlatformAccount.owner_id == monitor.owner_id,
        )
    )
    monitor.last_checked_at = datetime.now(timezone.utc)
    try:
        if not account or account.platform != "wechat":
            raise HTTPException(422, "账号不可用或暂不支持此平台的授权检查")
        await WeChatAdapter().check(account.config)
    except HTTPException as exc:
        monitor.last_status = "failed"
        monitor.last_error = str(exc.detail)
        if account:
            account.status = "needs_check"
    else:
        monitor.last_status = "healthy"
        monitor.last_error = ""
        account.status = "connected"
        account.last_synced_at = monitor.last_checked_at


def wechat_account(db: Session, draft: ArticleDraft, account_id: int | None = None) -> PlatformAccount:
    query = (
        select(PlatformAccount)
        .where(
            PlatformAccount.workspace_id == draft.workspace_id,
            PlatformAccount.owner_id == draft.owner_id,
            PlatformAccount.platform == "wechat",
        )
        .order_by(PlatformAccount.id)
    )
    if draft.account_id and account_id and draft.account_id != account_id:
        raise HTTPException(409, "稿件已绑定其他账号")
    if account_id or draft.account_id:
        query = query.where(PlatformAccount.id == (draft.account_id or account_id))
    accounts = list(db.scalars(query))
    if not accounts:
        raise HTTPException(400, "请先为该稿件的作者配置微信公众号")
    if len(accounts) > 1:
        raise HTTPException(409, "有多个公众号，请在稿件中指定目标账号")
    return accounts[0]


def record_publication(db: Session, draft: ArticleDraft, account: PlatformAccount, result: dict) -> None:
    db.add(
        PlatformPublication(
            workspace_id=draft.workspace_id,
            owner_id=draft.owner_id,
            draft_id=draft.id,
            account_id=account.id,
            external_id=result["media_id"],
            status=result["status"],
            payload=result,
        )
    )
    draft.status = "wechat_draft_created"
    draft.platform_payloads = {**draft.platform_payloads, "wechat": result, "account_id": account.id}
    account.status = "connected"


async def publish_draft(db: Session, draft: ArticleDraft, account: PlatformAccount) -> dict[str, Any]:
    jobs = draft_media(db, draft, draft.cover_job_id, draft.content_html)
    images: dict[int, bytes] = {}
    for job in jobs.values():
        if not job.result_url:
            raise HTTPException(422, "素材缺少文件，请先替换或移除")
        if job.asset_type == "image":
            file = resolved_file(db, job)
            if not file:
                raise HTTPException(422, "部分图片文件缺失，请重新选择素材")
            images[job.id] = file.content
    cover = images.pop(draft.cover_job_id) if draft.cover_job_id in images else None
    return await get_platform_adapter(account.platform).create_draft(
        {"config": account.config},
        draft.title,
        draft.digest,
        draft.content_html,
        cover=cover,
        images=images,
    )
