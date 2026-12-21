"""OpenAI-compatible chat completions client (DeepSeek, Qwen, Zhipu, Ollama, ...)."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Any, AsyncGenerator

import httpx

from ..models import Agent, Provider
from .crypto import decrypt_text


class LLMError(RuntimeError):
    pass


@dataclass
class LLMConfig:
    base_url: str
    api_key: str
    model: str
    temperature: float = 0.5
    provider_name: str = ""


def _endpoint(base_url: str) -> str:
    url = (base_url or "").strip().rstrip("/")
    if not url:
        raise LLMError("模型服务地址为空")
    if url.endswith("/chat/completions"):
        return url
    return url + "/chat/completions"


def env_llm_config() -> LLMConfig | None:
    """Read a default real model from environment variables.

    Priority: OPENAI_* -> DEEPSEEK_API_KEY -> DASHSCOPE_API_KEY.
    """
    openai_key = os.getenv("OPENAI_API_KEY", "").strip()
    openai_base = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").strip()
    openai_model = os.getenv("OPENAI_MODEL", "gpt-4o-mini").strip()
    if openai_key or (os.getenv("OPENAI_BASE_URL") and os.getenv("OPENAI_MODEL")):
        return LLMConfig(openai_base, openai_key, openai_model, 0.5, "环境变量 OPENAI")

    deepseek_key = os.getenv("DEEPSEEK_API_KEY", "").strip()
    if deepseek_key:
        return LLMConfig(
            os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1").strip(),
            deepseek_key,
            os.getenv("DEEPSEEK_MODEL", "deepseek-chat").strip(),
            0.5,
            "DeepSeek",
        )

    dashscope_key = os.getenv("DASHSCOPE_API_KEY", "").strip()
    if dashscope_key:
        return LLMConfig(
            os.getenv("DASHSCOPE_BASE_URL", "https://dashscope.aliyuncs.com/compatible-mode/v1").strip(),
            dashscope_key,
            os.getenv("DASHSCOPE_MODEL", "qwen-plus").strip(),
            0.5,
            "通义千问",
        )
    return None


def resolve_engine(db, node) -> LLMConfig | None:
    """Resolve the runtime engine for an agent node.

    Returns None for the built-in demo engine, or an LLMConfig for a real model.
    """
    if node.use_demo:
        return None
    if node.provider_id:
        provider = db.get(Provider, node.provider_id)
        if provider and (provider.base_url or "").strip():
            model = (node.model or provider.default_model or (provider.models_json or [""])[0] or "").strip()
            if model:
                return LLMConfig(
                    base_url=provider.base_url.strip(),
                    api_key=decrypt_text(provider.api_key_enc),
                    model=model,
                    temperature=node.temperature,
                    provider_name=provider.name,
                )
        # Provider was removed or is incomplete: fall through to auto resolution.
    env_cfg = env_llm_config()
    if env_cfg:
        env_cfg.temperature = node.temperature
        if node.model:
            env_cfg.model = node.model
        return env_cfg
    # Auto mode: use the owner's first configured provider that has a model.
    if node.owner_id:
        providers = (
            db.query(Provider)
            .filter(Provider.owner_id == node.owner_id)
            .order_by(Provider.id.asc())
            .all()
        )
        for provider in providers:
            model = (node.model or provider.default_model or (provider.models_json or [""])[0] or "").strip()
            if provider.base_url and model:
                return LLMConfig(
                    base_url=provider.base_url,
                    api_key=decrypt_text(provider.api_key_enc),
                    model=model,
                    temperature=node.temperature,
                    provider_name=provider.name,
                )
    return None


def _headers(cfg: LLMConfig) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if cfg.api_key:
        headers["Authorization"] = f"Bearer {cfg.api_key}"
    return headers


async def stream_chat(
    cfg: LLMConfig,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]] | None = None,
    *,
    temperature: float | None = None,
    max_tokens: int | None = None,
) -> AsyncGenerator[dict[str, Any], None]:
    """Stream one chat completion. Yields token events, then a final ``done`` event."""
    url = _endpoint(cfg.base_url)
    payload: dict[str, Any] = {
        "model": cfg.model,
        "messages": messages,
        "temperature": cfg.temperature if temperature is None else temperature,
        "stream": True,
    }
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"
    if max_tokens:
        payload["max_tokens"] = max_tokens

    content_parts: list[str] = []
    tool_calls: dict[int, dict[str, str]] = {}
    usage: dict[str, int] = {}
    finish_reason: str | None = None

    timeout = httpx.Timeout(connect=15.0, read=180.0, write=30.0, pool=15.0)
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            async with client.stream("POST", url, headers=_headers(cfg), json=payload) as resp:
                if resp.status_code >= 400:
                    raw = (await resp.aread()).decode("utf-8", errors="ignore")
                    raise _http_error(resp.status_code, raw)
                async for line in resp.aiter_lines():
                    line = line.strip()
                    if not line or line.startswith(":") or not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    if isinstance(chunk.get("usage"), dict):
                        usage["prompt_tokens"] = int(chunk["usage"].get("prompt_tokens") or 0)
                        usage["completion_tokens"] = int(chunk["usage"].get("completion_tokens") or 0)
                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    choice = choices[0] or {}
                    if choice.get("finish_reason"):
                        finish_reason = choice.get("finish_reason")
                    delta = choice.get("delta") or {}
                    text = delta.get("content")
                    if isinstance(text, list):
                        text = "".join(str(part.get("text", "")) for part in text if isinstance(part, dict))
                    if text:
                        content_parts.append(text)
                        yield {"type": "token", "content": text}
                    for tc in delta.get("tool_calls") or []:
                        idx = int(tc.get("index") or 0)
                        slot = tool_calls.setdefault(idx, {"id": "", "name": "", "arguments": ""})
                        if tc.get("id"):
                            slot["id"] = str(tc["id"])
                        fn = tc.get("function") or {}
                        if fn.get("name"):
                            slot["name"] += str(fn["name"])
                        if fn.get("arguments"):
                            slot["arguments"] += str(fn["arguments"])
    except LLMError:
        raise
    except httpx.TimeoutException as exc:
        raise LLMError("模型服务响应超时，请稍后重试或检查网络") from exc
    except httpx.HTTPError as exc:
        raise LLMError(f"无法连接模型服务：{exc}") from exc
    except Exception as exc:  # noqa: BLE001
        raise LLMError(f"模型调用失败：{exc}") from exc

    calls = []
    for idx in sorted(tool_calls):
        slot = tool_calls[idx]
        if not slot["name"]:
            continue
        calls.append(
            {
                "id": slot["id"] or f"call_{idx}",
                "type": "function",
                "function": {"name": slot["name"], "arguments": slot["arguments"] or "{}"},
            }
        )
    yield {
        "type": "done",
        "content": "".join(content_parts),
        "tool_calls": calls,
        "finish_reason": finish_reason,
        "usage": usage,
    }


def _http_error(status: int, raw: str) -> LLMError:
    message = raw.strip()
    try:
        parsed = json.loads(raw)
        err = parsed.get("error")
        if isinstance(err, dict):
            message = err.get("message") or err.get("code") or message
        elif isinstance(err, str):
            message = err
        elif parsed.get("message"):
            message = parsed.get("message")
    except (json.JSONDecodeError, AttributeError):
        pass
    message = (message or "").replace("\n", " ").strip()[:300]
    hints = {
        401: "API Key 无效或未授权",
        403: "没有访问该模型的权限",
        404: "接口地址或模型名称不正确",
        429: "请求过于频繁或额度不足",
    }
    hint = hints.get(status, "模型服务返回错误")
    return LLMError(f"{hint}（HTTP {status}）{('：' + message) if message else ''}")


async def test_provider(cfg: LLMConfig) -> tuple[bool, str]:
    """Send a tiny non-streaming request to verify credentials."""
    url = _endpoint(cfg.base_url)
    payload = {
        "model": cfg.model,
        "messages": [{"role": "user", "content": "请只回复：连接成功"}],
        "temperature": 0,
        "max_tokens": 24,
        "stream": False,
    }
    timeout = httpx.Timeout(connect=15.0, read=45.0, write=15.0, pool=15.0)
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, headers=_headers(cfg), json=payload)
            if resp.status_code >= 400:
                raise _http_error(resp.status_code, resp.text)
            data = resp.json()
        choices = data.get("choices") or []
        text = ""
        if choices:
            message = choices[0].get("message") or {}
            text = str(message.get("content") or "").strip()
        return True, f"连接成功 · 模型 {cfg.model} 已响应" + (f"（{text[:24]}）" if text else "")
    except LLMError as exc:
        return False, str(exc)
    except Exception as exc:  # noqa: BLE001
        return False, f"连接失败：{exc}"


def provider_config(provider: Provider, model: str | None = None) -> LLMConfig:
    chosen = (model or provider.default_model or (provider.models_json or [""])[0] or "").strip()
    return LLMConfig(
        base_url=provider.base_url,
        api_key=decrypt_text(provider.api_key_enc),
        model=chosen,
        temperature=0.3,
        provider_name=provider.name,
    )
