import asyncio
import base64
import io
import ipaddress
import re
import socket
from datetime import datetime, timezone
from urllib.parse import urlsplit

import httpx
from bs4 import BeautifulSoup
from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import SessionLocal
from .models import ArticleDraft, MediaFile, MediaGenerationJob, ModelProvider

LIMITS = {"image": 12 * 1024**2, "video": 32 * 1024**2}
MAX_PIXELS = 24_000_000


def resolved_file(db: Session, job: MediaGenerationJob) -> MediaFile | None:
    # Imported media points to an immutable original in the same account.
    return db.get(MediaFile, job.result.get("file_id", job.id))


def image_file(data: bytes, cover: bool, ratio: str = "", center: tuple[float, float] = (0.5, 0.5)) -> bytes:
    """Make both the local preview and the WeChat upload use the same crop."""
    try:
        with Image.open(io.BytesIO(data), formats=["PNG", "JPEG", "WEBP"]) as source:
            if source.width * source.height > MAX_PIXELS:
                raise ValueError("图片像素过大，请使用 2400 万像素以内的图片")
            image = ImageOps.exif_transpose(source).convert("RGBA")
            canvas = Image.new("RGB", image.size, "white")
            canvas.paste(image, mask=image.getchannel("A"))
            sizes = {
                "wide": (1410, 600),
                "portrait": (900, 1200),
                "story": (900, 1600),
                "square": (1080, 1080),
                "landscape": (1440, 810),
            }
            if cover or ratio:
                canvas = ImageOps.fit(
                    canvas, sizes.get(ratio, (1410, 600)), method=Image.Resampling.LANCZOS, centering=center
                )
            else:
                canvas.thumbnail((1600, 1800), Image.Resampling.LANCZOS)
            # Body image uploads need a compact JPEG.
            for quality in (90, 82, 72, 60, 48):
                output = io.BytesIO()
                canvas.save(output, format="JPEG", quality=quality, optimize=True)
                if output.tell() <= (2_000_000 if cover else 980_000):
                    return output.getvalue()
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise ValueError("无法读取图片，请使用 JPG、PNG 或 WebP") from exc
    raise ValueError("图片压缩后仍然过大，请选择其他图片")


def store_file(db: Session, job: MediaGenerationJob, data: bytes) -> None:
    if not data or len(data) > LIMITS[job.asset_type]:
        raise ValueError("文件为空或超过大小上限")
    if job.asset_type == "image":
        data = image_file(data, job.result["placement"] == "cover")
        mime = "image/jpeg"
    elif data[4:8] == b"ftyp" and data[8:12] in (
        b"isom",
        b"iso2",
        b"iso5",
        b"iso6",
        b"mp41",
        b"mp42",
        b"avc1",
        b"M4V ",
        b"dash",
    ):
        mime = "video/mp4"
    elif data.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in data[:64]:
        mime = "video/webm"
    else:
        raise ValueError("请使用 MP4 或 WebM 视频")
    db.add(MediaFile(job_id=job.id, mime=mime, content=data))
    job.status = "completed"
    job.result_url = f"/api/media/jobs/{job.id}/content"
    job.completed_at = datetime.now(timezone.utc)


def media_provider(
    db: Session, workspace_id: int, asset_type: str, provider_id: int | None = None
) -> ModelProvider:
    query = select(ModelProvider).where(
        ModelProvider.workspace_id == workspace_id,
        ModelProvider.kind == asset_type,
        ModelProvider.enabled.is_(True),
    )
    if provider_id is not None:
        query = query.where(ModelProvider.id == provider_id)
    else:
        query = query.where(
            ModelProvider.base_url != "", ModelProvider.default_model != "", ModelProvider.api_key != ""
        )
    provider = db.scalar(query.order_by(ModelProvider.id))
    if provider_id is not None and not provider:
        raise HTTPException(400, "供应商不可用或与素材类型不匹配")
    if not provider or not (provider.api_key.strip() and provider.base_url and provider.default_model):
        kind = "图片" if asset_type == "image" else "视频"
        raise HTTPException(422, f"请在工作区设置中配置{kind}模型，或直接上传本地文件")
    return provider


def new_job(
    db: Session,
    draft: ArticleDraft,
    asset_type: str,
    placement: str,
    prompt: str,
    provider_id: int | None = None,
    *,
    upload: bool = False,
) -> MediaGenerationJob:
    if placement == "cover" and asset_type != "image":
        raise HTTPException(422, "公众号封面必须是图片")
    if not prompt.strip():
        raise HTTPException(422, "请输入素材描述")
    provider = None if upload else media_provider(db, draft.workspace_id, asset_type, provider_id)
    job = MediaGenerationJob(
        workspace_id=draft.workspace_id,
        owner_id=draft.owner_id,
        draft_id=draft.id,
        provider_id=provider.id if provider else None,
        asset_type=asset_type,
        status="running",
        prompt=prompt.strip(),
        result={
            "placement": placement,
            "upload": upload,
            "provider": "本地上传" if upload else provider.name,
        },
    )
    db.add(job)
    db.flush()
    return job


async def download(url: str, max_size: int) -> bytes:
    # Never forward provider credentials or follow redirects to arbitrary hosts.
    parsed = urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("供应商应返回可直接下载的 HTTPS 地址或 Base64 文件")
    addresses = await asyncio.get_running_loop().getaddrinfo(
        parsed.hostname, parsed.port or 443, type=socket.SOCK_STREAM
    )
    if not addresses or any(not ipaddress.ip_address(row[4][0]).is_global for row in addresses):
        raise ValueError("素材下载地址必须为公网地址")
    result = bytearray()
    async with httpx.AsyncClient(timeout=90, follow_redirects=False, trust_env=False) as client:
        async with client.stream("GET", url) as response:
            response.raise_for_status()
            async for chunk in response.aiter_bytes():
                if len(result) + len(chunk) > max_size:
                    raise ValueError("供应商返回的文件超过大小上限")
                result.extend(chunk)
    return bytes(result)


async def run_generation(job_id: int, refresh: bool = False) -> None:
    with SessionLocal() as db:
        job = db.get(MediaGenerationJob, job_id)
        if not job or job.status != "running":
            return
        provider = db.get(ModelProvider, job.provider_id)
        try:
            if (
                not provider
                or not provider.enabled
                or not provider.api_key
                or provider.workspace_id != job.workspace_id
                or provider.kind != job.asset_type
            ):
                raise ValueError("请检查素材供应商设置")
            default = "/images/generations" if job.asset_type == "image" else "/videos/generations"
            path = provider.config.get("endpoint") or default
            if refresh:
                task = job.result["task_id"]
                path = (provider.config.get("status_endpoint") or path.rstrip("/") + "/{id}").replace(
                    "{id}", task
                )
            url = provider.base_url.rstrip("/") + "/" + path.lstrip("/")
            headers = {"Authorization": f"Bearer {provider.api_key}"}
            async with httpx.AsyncClient(timeout=150) as client:
                if refresh:
                    response = await client.get(url, headers=headers)
                else:
                    payload = {"model": provider.default_model, "prompt": job.prompt}
                    if job.asset_type == "image":
                        payload["size"] = provider.config.get("size") or "1536x1024"
                    response = await client.post(url, json=payload, headers=headers)
                response.raise_for_status()
                data = response.json()
            item = data.get("data") or data.get("video_result") or data
            if isinstance(item, list):
                item = item[0]
            state = str(data.get("status") or data.get("task_status") or item.get("status", "")).lower()
            if data.get("error") or state in ("failed", "error", "cancelled", "canceled", "fail"):
                raise ValueError("供应商生成失败，请检查模型配置和描述后重试")
            link = item.get("url") or item.get("video_url")
            encoded = item.get("b64_json")
            task_id = item.get("task_id") or item.get("id") or data.get("id") or job.result.get("task_id")
            if encoded or link:
                raw = (
                    base64.b64decode(encoded.split(",")[-1], validate=True)
                    if encoded
                    else await download(link, LIMITS[job.asset_type])
                )
                store_file(db, job, raw)
            elif (
                task_id
                and re.fullmatch(r"[\w:-]{1,200}", str(task_id))
                and state not in ("completed", "success", "succeeded")
            ):
                job.status = "submitted"
                job.result = {**job.result, "task_id": str(task_id)}
            else:
                raise ValueError("供应商未返回可用的素材文件")
        except (httpx.HTTPError, OSError, ValueError, AttributeError, TypeError, IndexError, KeyError) as exc:
            job.status = "failed"
            job.completed_at = datetime.now(timezone.utc)
            job.error = (
                str(exc)
                if isinstance(exc, ValueError) and not isinstance(exc, (UnicodeError,))
                else "素材生成失败，请检查供应商接口和模型设置"
            )
            if isinstance(exc, httpx.HTTPStatusError):
                job.error = f"素材请求失败（HTTP {exc.response.status_code}），请检查模型配置"
        db.commit()


def draft_media(
    db: Session, draft: ArticleDraft, cover_id: int | None, html: str
) -> dict[int, MediaGenerationJob]:
    """Resolve only completed jobs belonging to this exact draft and placement."""
    refs: dict[int, tuple[str, str]] = {}
    if cover_id:
        refs[cover_id] = ("image", "cover")
    if "data-media-job" in html.lower():
        soup = BeautifulSoup(html, "html.parser")
        for tag in soup.select("[data-media-job]"):
            raw = tag["data-media-job"]
            if tag.name not in ("img", "video") or not re.fullmatch(r"[1-9]\d{0,9}", raw):
                raise HTTPException(422, "正文素材标记无效")
            kind = "image" if tag.name == "img" else "video"
            if refs.setdefault(int(raw), (kind, "body")) != (kind, "body"):
                raise HTTPException(422, "素材用途冲突")
    if not refs:
        return {}
    jobs = db.scalars(
        select(MediaGenerationJob).where(
            MediaGenerationJob.id.in_(refs),
            MediaGenerationJob.workspace_id == draft.workspace_id,
            MediaGenerationJob.owner_id == draft.owner_id,
            MediaGenerationJob.draft_id == draft.id,
            MediaGenerationJob.status == "completed",
        )
    )
    found = {j.id: j for j in jobs if (j.asset_type, j.result.get("placement")) == refs[j.id]}
    if len(found) != len(refs):
        raise HTTPException(422, "素材不属于本稿件、用途不匹配或尚未生成完成")
    return found
