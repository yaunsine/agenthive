"""MCP client helpers.

Connections are opened per operation (discover / call) which keeps the server
stateless and robust for a local-first studio. Tools are cached on McpServer rows.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
from contextlib import asynccontextmanager
from typing import Any

from sqlalchemy.orm import Session

from ..config import BASE_DIR
from ..models import McpServer, utcnow
from .crypto import decrypt_json, encrypt_json

CONNECT_TIMEOUT = 25
CALL_TIMEOUT = 45


class McpError(RuntimeError):
    pass


def _merge_env(server: McpServer) -> dict[str, str]:
    env = {str(k): str(v) for k, v in decrypt_json(server.env_enc).items()}
    env.setdefault("PYTHONUTF8", "1")
    env.setdefault("PYTHONIOENCODING", "utf-8")
    return env


def _build_headers(server: McpServer) -> dict[str, str]:
    return {str(k): str(v) for k, v in decrypt_json(server.headers_enc).items()}


def _stdio_params(server: McpServer):
    from mcp import StdioServerParameters

    if server.is_builtin:
        command = sys.executable
        args = ["-m", "app.mcp_demo_server"]
        env = dict(os.environ)
        env.update(_merge_env(server))
        env["PYTHONPATH"] = str(BASE_DIR) + os.pathsep + env.get("PYTHONPATH", "")
        return StdioServerParameters(command=command, args=args, env=env, cwd=str(BASE_DIR))
    command = (server.command or "").strip()
    if not command:
        raise McpError("未配置启动命令")
    args = [str(a) for a in (server.args_json or [])]
    env = _merge_env(server)
    return StdioServerParameters(command=command, args=args, env=env)


@asynccontextmanager
async def _open_session(server: McpServer):
    from mcp import ClientSession

    transport = server.transport or "stdio"
    if transport == "stdio":
        from mcp.client.stdio import stdio_client

        async with stdio_client(_stdio_params(server)) as (read_stream, write_stream):
            async with ClientSession(read_stream, write_stream) as session:
                await session.initialize()
                yield session
        return

    url = (server.url or "").strip()
    if not url:
        raise McpError("未配置服务地址 URL")
    headers = _build_headers(server)
    if transport == "streamable_http":
        from mcp.client.streamable_http import streamablehttp_client

        async with streamablehttp_client(url, headers=headers or None, timeout=CONNECT_TIMEOUT) as (read_stream, write_stream, _):
            async with ClientSession(read_stream, write_stream) as session:
                await session.initialize()
                yield session
        return
    if transport == "sse":
        from mcp.client.sse import sse_client

        async with sse_client(url, headers=headers or None, timeout=CONNECT_TIMEOUT) as (read_stream, write_stream):
            async with ClientSession(read_stream, write_stream) as session:
                await session.initialize()
                yield session
        return
    raise McpError(f"不支持的传输方式：{transport}")


def _friendly_error(exc: BaseException) -> str:
    text = str(exc).strip()
    if not text:
        text = exc.__class__.__name__
    if len(text) > 400:
        text = text[:400] + "…"
    return text


async def list_server_tools(server: McpServer) -> list[dict]:
    from mcp import ClientSession  # noqa: F401 - ensure SDK import errors surface here

    async def _run():
        async with _open_session(server) as session:
            result = await session.list_tools()
            tools = []
            for tool in result.tools:
                tools.append(
                    {
                        "name": tool.name,
                        "description": (tool.description or "").strip()[:1200],
                        "input_schema": tool.inputSchema or {"type": "object", "properties": {}},
                    }
                )
            return tools

    try:
        return await asyncio.wait_for(_run(), timeout=CONNECT_TIMEOUT + 5)
    except asyncio.TimeoutError as exc:
        raise McpError("连接超时，请检查 MCP 服务是否已启动") from exc
    except McpError:
        raise
    except Exception as exc:  # noqa: BLE001 - anyio task groups wrap errors
        raise McpError(_friendly_error(exc)) from exc


async def call_server_tool(server: McpServer, tool_name: str, arguments: dict[str, Any] | None = None) -> tuple[str, bool]:
    """Call an MCP tool. Returns (text, is_error)."""

    async def _run():
        async with _open_session(server) as session:
            return await session.call_tool(tool_name, arguments or {})

    try:
        result = await asyncio.wait_for(_run(), timeout=CALL_TIMEOUT)
    except asyncio.TimeoutError:
        return f"工具调用超时（{tool_name}）", True
    except Exception as exc:  # noqa: BLE001
        return f"MCP 工具调用失败：{_friendly_error(exc)}", True

    parts: list[str] = []
    for item in result.content or []:
        kind = getattr(item, "type", None)
        if kind == "text":
            parts.append(getattr(item, "text", ""))
        elif kind == "resource":
            resource = getattr(item, "resource", None)
            parts.append(getattr(resource, "text", "") or "(二进制资源)")
        elif kind == "resource_link":
            parts.append(f"[资源链接] {getattr(item, 'uri', '')}")
        else:
            try:
                parts.append(json.dumps(item.model_dump(), ensure_ascii=False, default=str))
            except Exception:  # noqa: BLE001
                parts.append(str(item))
    text = "\n".join(p for p in parts if p).strip()
    return (text or "（工具未返回文本内容）"), bool(result.isError)


async def test_and_cache_server(db: Session, server: McpServer) -> tuple[bool, str, list[dict]]:
    """Connect, discover tools, update cache fields. Does not commit."""
    try:
        tools = await list_server_tools(server)
        server.tools_cache_json = tools
        server.last_status = "ok"
        server.last_error = ""
        server.last_connected_at = utcnow()
        return True, f"连接成功，发现 {len(tools)} 个工具", tools
    except Exception as exc:  # noqa: BLE001
        message = _friendly_error(exc)
        server.last_status = "error"
        server.last_error = message[:480]
        return False, f"连接失败：{message}", []


def set_server_secrets(server: McpServer, env: dict | None, headers: dict | None, *, keep_existing: bool = True) -> None:
    """Encrypt env/headers maps, optionally preserving previous values for blank fields."""
    from .crypto import MASK

    def _prepare(incoming: dict | None, existing: dict) -> dict[str, str]:
        result: dict[str, str] = {}
        for key, val in (incoming or {}).items():
            key = str(key).strip()
            if not key:
                continue
            if val == MASK and keep_existing:
                result[key] = str(existing.get(key, ""))
            else:
                result[key] = str(val or "")
        return result

    if env is not None:
        merged = _prepare(env, decrypt_json(server.env_enc))
        server.env_enc = encrypt_json(merged)
    if headers is not None:
        merged = _prepare(headers, decrypt_json(server.headers_enc))
        server.headers_enc = encrypt_json(merged)
