import re
from datetime import timedelta, timezone

from bs4 import BeautifulSoup
from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from .models import PlatformPublication, now_utc
from .platforms import publish_draft, record_publication, wechat_account
from .records import Delivery, Edition, current_edition, ownership, snapshot
from .wechat import UnknownDelivery, WeChatAdapter


def active_delivery(db, draft):
    return db.scalar(
        select(Delivery).where(Delivery.draft_id == draft.id, Delivery.status.in_(("sending", "unknown")))
    )


def stale(time):
    if not time.tzinfo:
        time = time.replace(tzinfo=timezone.utc)
    return now_utc() - time > timedelta(minutes=12)


def finish(db, draft, account, delivery, result):
    delivery.status = "created"
    delivery.error = ""
    delivery.external_id = result["media_id"]
    record_publication(db, draft, account, result)
    db.commit()
    return result


async def submit(db, draft, account_id=None):
    if draft.status == "wechat_draft_created" and draft.has_wechat_copy:
        raise HTTPException(409, "这份稿件已存入公众号草稿箱")
    if active_delivery(db, draft):
        raise HTTPException(409, "上次提交尚未确认，请先核对微信草稿箱")
    account = wechat_account(db, draft, account_id)
    if not draft.title.strip() or not draft.content_html.strip():
        raise HTTPException(422, "请先填写标题和正文")
    if not (draft.cover_job_id or account.config.get("thumb_media_id")):
        raise HTTPException(422, "请先设置公众号封面")
    version = current_edition(db, draft) or snapshot(db, draft, "首次提交")
    delivery = db.scalar(
        select(Delivery).where(Delivery.edition_id == version.id, Delivery.account_id == account.id)
    )
    if delivery:
        claimed = db.execute(
            update(Delivery)
            .where(Delivery.id == delivery.id, Delivery.status == "failed")
            .values(status="sending", error="", updated_at=now_utc())
        )
        if not claimed.rowcount:
            raise HTTPException(409, "此版本已在提交或已创建，请勿重复提交")
    else:
        delivery = Delivery(
            **ownership(draft),
            draft_id=draft.id,
            account_id=account.id,
            edition_id=version.id,
            status="sending",
        )
        db.add(delivery)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "此版本正在提交") from None
    try:
        db.refresh(draft)
        if current_edition(db, draft).id != version.id:
            raise HTTPException(409, "稿件已更新，请重新提交")
        result = await publish_draft(db, draft, account)
    except HTTPException as exc:
        delivery.status = "unknown" if isinstance(exc, UnknownDelivery) else "failed"
        delivery.error = str(exc.detail)
        db.commit()
        raise
    return finish(db, draft, account, delivery, result)


def plain(html):
    content = BeautifulSoup(html or "", "html.parser")
    for video in content.select("video[data-media-job]"):
        video.replace_with("观看视频")
    return re.sub(r"\s+", "", content.get_text())


async def reconcile(db, draft, media_id="", confirm_absent=False):
    delivery = active_delivery(db, draft)
    if not delivery or (delivery.status == "sending" and not stale(delivery.updated_at)):
        raise HTTPException(409, "没有需要核对的提交，或提交仍在进行")
    account = wechat_account(db, draft, delivery.account_id)
    version = db.get(Edition, delivery.edition_id)
    if current_edition(db, draft).id != version.id:
        raise HTTPException(409, "核对期间稿件版本已变化")
    rows = await WeChatAdapter().lookup(account.config, media_id)
    matches = [
        r
        for r in rows
        if r.get("title") == version.snapshot["title"]
        and (not r.get("digest") or r.get("digest") == version.snapshot["digest"])
        and plain(r.get("content")) == plain(version.snapshot["content_html"])
    ]
    unique = {r["media_id"] for r in matches}
    if not unique:
        if confirm_absent and not media_id:
            if not db.execute(
                update(Delivery)
                .where(Delivery.id == delivery.id, Delivery.status.in_(("unknown", "sending")))
                .values(status="failed", error="作者已核对完整草稿箱并确认未创建，可以再次提交")
            ).rowcount:
                raise HTTPException(409, "提交状态已变更，请刷新")
            db.commit()
            return {"status": "failed", "message": delivery.error}
        return {
            "status": "unknown",
            "message": "未匹配到相同稿件。请在微信完整草稿箱中核实，或指定草稿 media_id 核对。",
        }
    if len(unique) != 1:
        raise HTTPException(409, "存在多篇相同内容，请输入具体的微信草稿 media_id")
    external = unique.pop()
    if db.scalar(
        select(PlatformPublication.id).where(
            PlatformPublication.account_id == account.id, PlatformPublication.external_id == external
        )
    ):
        raise HTTPException(409, "该微信草稿已关联其他提交，请核对版本")
    if not db.execute(
        update(Delivery)
        .where(Delivery.id == delivery.id, Delivery.status.in_(("unknown", "sending")))
        .values(status="created")
    ).rowcount:
        raise HTTPException(409, "已核对，请刷新")
    return finish(
        db, draft, account, delivery, {"status": "created", "media_id": external, "reconciled": True}
    )
