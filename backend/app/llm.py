import json
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .models import ModelProvider


class ModelError(RuntimeError):
    """Actionable message safe for the workflow log, without headers or response bodies."""


class LLMClient:
    """Use the workspace default or an explicitly configured service credential."""

    def __init__(self, db: Session | None = None, workspace_id: int | None = None) -> None:
        self.settings = get_settings()
        self.provider = None
        self.usage: list[int] = []
        if db and workspace_id:
            available = list(db.scalars(
                select(ModelProvider).where(
                    ModelProvider.workspace_id == workspace_id,
                    ModelProvider.kind == "llm",
                    ModelProvider.enabled.is_(True),
                    ModelProvider.api_key != "",
                ).order_by(ModelProvider.id)
            ))
            self.provider = next((p for p in available if p.config.get("preferred")), None)
            if self.provider is None and available:
                self.provider = available[0]

    @property
    def enabled(self) -> bool:
        return bool(self.provider or self.settings.llm_api_key)

    @property
    def model(self) -> str:
        return self.provider.default_model if self.provider else self.settings.llm_model

    async def complete_json(self, system: str, user: str) -> dict[str, Any]:
        if not self.enabled:
            raise ModelError("请在工作区设置中配置并启用文本模型")
        provider = self.provider
        base_url = (provider.base_url if provider else self.settings.llm_base_url).rstrip("/")
        api_key = provider.api_key if provider else self.settings.llm_api_key
        payload = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "response_format": {"type": "json_object"},
        }
        if not self.model.startswith(("gpt-5", "gpt-6", "o1", "o3", "o4")):
            payload["temperature"] = 0.35
        if base_url in {"https://api.deepseek.com", "https://api.deepseek.com/v1"}:
            payload["thinking"] = {"type": "disabled"}
        headers = {"Authorization": f"Bearer {api_key.strip()}"}
        try:
            async with httpx.AsyncClient(timeout=90) as client:
                response = await client.post(f"{base_url}/chat/completions", json=payload, headers=headers)
                response.raise_for_status()
                data = response.json()
                result = json.loads(data["choices"][0]["message"]["content"])
                if not isinstance(result, dict) or not result:
                    raise ValueError
                usage = data.get("usage") or {}
                self.usage.append(usage.get("total_tokens", 0))
                return result
        except httpx.HTTPStatusError as exc:
            code = exc.response.status_code
            reason = {
                400: "请检查模型名称及 JSON 输出支持",
                401: "请检查 API Key",
                402: "供应商账户余额不足",
                403: "请检查接口权限",
                404: "请检查接口地址和模型名称",
                429: "请求超限，请稍后重试",
            }.get(code, "请检查供应商服务状态")
            raise ModelError(f"文本模型调用失败（HTTP {code}），{reason}") from None
        except (httpx.HTTPError, httpx.InvalidURL):
            raise ModelError("文本模型连接失败，请检查服务地址和网络后重试") from None
        except (KeyError, IndexError, ValueError, AttributeError, TypeError):
            raise ModelError("文本模型未返回有效 JSON，请检查模型配置后重试") from None
