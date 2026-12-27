import re
from ipaddress import ip_address
from typing import Any
from urllib.parse import urlsplit

import httpx
from bs4 import BeautifulSoup
from cryptography.fernet import InvalidToken
from fastapi import HTTPException

from .config import get_settings
from .security import decrypt_secret


def required(response: httpx.Response, key: str, action: str) -> str:
    response.raise_for_status()
    data = response.json()
    if data.get("errcode") or not data.get(key):
        code = data.get("errcode", "未知")
        hints = {
            40001: "请检查 App Secret 或重新获取访问令牌",
            40013: "请核对公众号 AppID",
            40125: "请核对公众号 App Secret",
            40164: "请在公众号 IP 白名单中添加服务器出口 IP",
            48001: "请检查公众号是否有此接口的权限",
            45009: "接口调用次数达到上限",
            45003: "请缩短文章标题",
            45004: "请缩短文章正文",
            45006: "请缩短文章摘要",
        }
        hint = hints.get(code, "请检查公众号接口配置")
        if code == 40164:
            match = re.search(r"invalid ip ([0-9a-fA-F:.]+)", data.get("errmsg", ""), re.I)
            if match:
                try:
                    hint += f" {ip_address(match.group(1))}"
                except ValueError:
                    pass
        raise HTTPException(502, f"微信{action}失败（{code}），{hint}")
    return data[key]


class UnknownDelivery(HTTPException):
    def __init__(self):
        super().__init__(502, "微信未返回明确的创建结果，请先核对草稿箱，系统不会自动重发")


class WeChatAdapter:
    platform = "wechat"

    base = "https://api.weixin.qq.com/cgi-bin"

    async def access_token(self, client: httpx.AsyncClient, app_id: str, app_secret: str) -> str:
        # Normal mode avoids invalidating a token used by another service.
        return required(
            await client.post(
                f"{self.base}/stable_token",
                json={
                    "grant_type": "client_credential",
                    "appid": app_id.strip(),
                    "secret": app_secret.strip(),
                    "force_refresh": False,
                },
            ),
            "access_token",
            "授权",
        )

    @staticmethod
    def credentials(config: dict[str, Any]) -> tuple[str, str]:
        settings = get_settings()
        app_id = config.get("app_id") or settings.wechat_app_id
        secret = config.get("app_secret")
        if secret and config.get("encrypted"):
            try:
                secret = decrypt_secret(secret) if settings.fernet_key else ""
            except (InvalidToken, ValueError):
                raise HTTPException(422, "请检查服务端密钥并重新接入公众号") from None
        if not secret and app_id == settings.wechat_app_id:
            secret = settings.wechat_app_secret
        if not app_id or not secret:
            raise HTTPException(422, "请先在账号监控中填写公众号 AppID 和 App Secret")
        return app_id, secret

    async def check(self, config: dict[str, Any]) -> None:
        app_id, secret = self.credentials(config)
        try:
            async with httpx.AsyncClient(timeout=20) as client:
                await self.access_token(client, app_id, secret)
        except (httpx.HTTPError, ValueError):
            raise HTTPException(502, "连接微信授权服务失败，请稍后重试") from None

    async def lookup(self, config: dict, media_id: str = "") -> list[dict]:
        """Read a specific WeChat draft, or recent drafts after an ambiguous timeout."""
        try:
            async with httpx.AsyncClient(timeout=30) as client:
                token = await self.access_token(client, *self.credentials(config))
                action = "get" if media_id else "batchget"
                payload = {"media_id": media_id} if media_id else {"offset": 0, "count": 20, "no_content": 0}
                res = await client.post(
                    f"{self.base}/draft/{action}", params={"access_token": token}, json=payload
                )
                res.raise_for_status()
                data = res.json()
                if data.get("errcode"):
                    required(res, "news_item", "草稿核对")
                rows = [{"media_id": media_id, "content": data}] if media_id else data.get("item", [])
                return [
                    {"media_id": row["media_id"], **article}
                    for row in rows
                    for article in row["content"]["news_item"]
                ]
        except (httpx.HTTPError, ValueError, TypeError, KeyError):
            raise HTTPException(502, "微信草稿核对失败，请稍后再查") from None

    async def create_draft(
        self,
        account: dict[str, Any],
        title: str,
        digest: str,
        content_html: str,
        *,
        cover: bytes | None = None,
        images: dict[int, bytes] | None = None,
    ) -> dict[str, Any]:
        config = account.get("config", {})
        app_id, app_secret = self.credentials(config)
        thumb_id = config.get("thumb_media_id")
        if not (cover or thumb_id):
            raise HTTPException(422, "请先为文章设置公众号封面")

        soup = BeautifulSoup(content_html, "html.parser")
        for video in soup.select("video[data-media-job]"):
            link = video.get("data-public-url", "")
            try:
                parsed = urlsplit(link)
            except ValueError as exc:
                raise HTTPException(422, "请检查正文视频的公开链接") from exc
            if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
                raise HTTPException(
                    422, "当前公众号适配器以链接方式保留视频，请为视频填写公开的 HTTPS 链接或移除视频"
                )
            anchor = soup.new_tag("a", href=link)
            anchor.string = "观看视频"
            video.replace_with(anchor)

        base = self.base
        try:
            async with httpx.AsyncClient(timeout=45) as client:
                token = await self.access_token(client, app_id, app_secret)
                params = {"access_token": token}
                if cover:
                    thumb_id = required(
                        await client.post(
                            f"{base}/material/add_material",
                            params={**params, "type": "image"},
                            files={"media": ("cover.jpg", cover, "image/jpeg")},
                        ),
                        "media_id",
                        "封面上传",
                    )
                for job_id, data in (images or {}).items():
                    url = required(
                        await client.post(
                            f"{base}/media/uploadimg",
                            params=params,
                            files={"media": (f"image-{job_id}.jpg", data, "image/jpeg")},
                        ),
                        "url",
                        "正文配图上传",
                    )
                    for image in soup.find_all("img", attrs={"data-media-job": str(job_id)}):
                        image.attrs = {
                            "src": url,
                            "alt": image.get("alt", ""),
                            "style": "max-width:100%;height:auto",
                        }
                payload = {
                    "articles": [
                        {
                            "title": title[:64],
                            "digest": digest[:128],
                            "content": str(soup),
                            "thumb_media_id": thumb_id,
                            "need_open_comment": 0,
                            "only_fans_can_comment": 0,
                        }
                    ]
                }
                try:
                    response = await client.post(f"{base}/draft/add", params=params, json=payload)
                    response.raise_for_status()
                    body = response.json()
                    if not isinstance(body, dict) or not (body.get("errcode") or body.get("media_id")):
                        raise UnknownDelivery()
                    media_id = required(response, "media_id", "草稿创建")
                except (httpx.HTTPError, ValueError):
                    raise UnknownDelivery() from None
                return {"media_id": media_id, "status": "created"}
        except (httpx.HTTPError, ValueError):
            raise HTTPException(502, "微信授权或素材上传失败，请稍后重试") from None
