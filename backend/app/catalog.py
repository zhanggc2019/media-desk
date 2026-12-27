"""Offline presets and account-specific OpenAI-compatible model discovery."""

from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException

from .models import ModelProvider

OPENAI = "https://api.openai.com/v1"
ZHIPU = "https://open.bigmodel.cn/api/paas/v4"
TOKEN_PLUS = "https://api.tokenplus.cn/v1"
DEEPSEEK = "https://api.deepseek.com/v1"


@dataclass(frozen=True)
class Preset:
    name: str
    kind: str
    base: str
    models: tuple[str, ...]
    previous: str = ""
    endpoint: str = ""
    status_endpoint: str = ""
    size: str = ""

    @property
    def default(self) -> str:
        return self.models[0] if self.models else ""

    def config(self) -> dict[str, Any]:
        values = {"endpoint": self.endpoint, "status_endpoint": self.status_endpoint, "size": self.size}
        return {"preset": True, **{k: v for k, v in values.items() if v}}


# The presets are suggestions. Only /models can tell us what a particular key can use.
PRESETS = {
    "deepseek": Preset("DeepSeek", "llm", DEEPSEEK, ("deepseek-flash", "deepseek-v4-pro"), "deepseek-chat"),
    "zhipu": Preset("智谱 GLM", "llm", ZHIPU, (
        "glm-5.4", "glm-5.3-flash", "glm-5.3-flashx", "glm-5.3", "glm-5.2",
    ), "glm-4.5-flash"),
    "openai": Preset("OpenAI 兼容接口", "llm", OPENAI, (
        "gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna",
    ), "gpt-4o-mini"),
    "token_plus": Preset("TokenPlus", "llm", TOKEN_PLUS, (
        "deepseek/deepseek-v4.1-flash-1214", "z-ai/glm-5.4", "minimax/m4",
        "z-ai/glm-5.3-flash", "deepseek/deepseek-v4.1-flash",
    )),
    "openai-image": Preset("OpenAI 图片生成", "image", OPENAI, (
        "gpt-image-2.6-flare", "gpt-image-2.6-sunburst", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst",
    ), "gpt-image-1", endpoint="/images/generations"),
    "zhipu-image": Preset("智谱 GLM-Image", "image", ZHIPU, ("glm-image",),
                          endpoint="/images/generations", size="1728x960"),
    "zhipu-video": Preset("智谱 CogVideoX", "video", ZHIPU, ("cogvideox-3",),
                          endpoint="/videos/generations", status_endpoint="/async-result/{id}"),
    "video-generic": Preset("通用视频生成", "video", "", (), "video-model", endpoint="/videos/generations"),
}


def preset_models(item: ModelProvider) -> list[str]:
    preset = PRESETS.get(item.slug)
    if not preset or preset.kind != item.kind or preset.base != item.base_url.rstrip("/"):
        return []
    return list(preset.models)


def matches_kind(row: dict, kind: str) -> bool:
    name = row["id"].lower().split("/")[-1]
    architecture = row.get("architecture") or {}
    outputs = row.get("output_modalities") or architecture.get("output_modalities")
    if outputs:
        return ("text" if kind == "llm" else kind) in outputs
    # OpenAI's basic list often has just an id. Match output models, keeping vision
    # chat models in text and separating non-generative endpoints.
    if any(x in name for x in ("embedding", "tts", "speech", "audio", "whisper", "transcribe",
                                "realtime", "moderation", "rerank", "ocr", "search-preview")):
        return False
    if any(x in name for x in ("image", "dall-e", "cogview", "flux", "seedream", "stable-diffusion")):
        return kind == "image"
    if any(x in name for x in ("video", "sora", "veo-", "seedance", "kling")):
        return kind == "video"
    return kind == "llm"


async def discover_models(provider: ModelProvider, api_key: str = "") -> list[str]:
    base = provider.base_url.strip().rstrip("/")
    key = api_key.strip() or provider.api_key.strip()
    if not key:
        raise HTTPException(422, "请填写该供应商的 API Key 后刷新")
    try:
        url = urlsplit(base)
        if (url.scheme not in {"https", "http"} or not url.hostname or url.username
                or url.password or url.query or url.fragment):
            raise ValueError
    except ValueError:
        raise HTTPException(422, "请检查供应商接口地址") from None
    params = {}
    if base == TOKEN_PLUS and provider.kind == "llm":
        params = {"output_modalities": "text", "sort": "newest", "limit": 1000}
    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=False) as client:
            response = await client.get(
                f"{base}/models", params=params, headers={"Authorization": f"Bearer {key}"}
            )
            response.raise_for_status()
            rows = response.json()["data"]
            if not isinstance(rows, list):
                raise ValueError
            names = [
                item["id"] for item in rows
                if isinstance(item, dict) and isinstance(item.get("id"), str)
                and 0 < len(item["id"]) <= 160 and matches_kind(item, provider.kind)
            ]
    except httpx.HTTPStatusError as exc:
        code = exc.response.status_code
        hint = "请核对密钥和模型权限" if code in (401, 403) else "可继续使用预设或手动填写"
        raise HTTPException(502, f"无法获取模型列表（HTTP {code}），{hint}") from None
    except (httpx.HTTPError, httpx.InvalidURL, AttributeError, TypeError, ValueError, KeyError):
        raise HTTPException(502, "无法读取供应商的模型列表，可继续使用预设或手动填写") from None
    if not names:
        raise HTTPException(422, "接口没有返回匹配此分类的模型，可手动填写模型 ID")
    return list(dict.fromkeys(names))
