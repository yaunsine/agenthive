"""MCP server registry routes."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import McpServer, utcnow
from ..services.crypto import encrypt_json
from ..services.mcp_client import set_server_secrets, test_and_cache_server
from ..services.serializers import mcp_public
from .deps import get_current_user

router = APIRouter(prefix="/api/mcp-servers", tags=["mcp"])


class McpIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    transport: str = "stdio"
    command: str | None = Field(default=None, max_length=300)
    args: list[str] = Field(default_factory=list)
    env: dict[str, str] | None = None
    url: str | None = Field(default=None, max_length=500)
    headers: dict[str, str] | None = None
    enabled: bool = True


def _validate_payload(payload: McpIn) -> tuple[str, str, list[str], str]:
    transport = payload.transport if payload.transport in ("stdio", "streamable_http", "sse") else None
    if not transport:
        raise HTTPException(status_code=400, detail="传输方式仅支持 stdio、streamable_http 或 sse")
    command = (payload.command or "").strip()
    url = (payload.url or "").strip()
    args = [str(a) for a in payload.args if str(a).strip() != ""][:40]
    if transport == "stdio":
        if not command:
            raise HTTPException(status_code=400, detail="stdio 服务需要填写启动命令，例如 npx 或 python")
        return transport, command, args, ""
    if not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="HTTP/SSE 服务需要填写以 http:// 或 https:// 开头的 URL")
    return transport, "", [], url


@router.get("")
def list_servers(user=Depends(get_current_user), db: Session = Depends(get_db)):
    servers = (
        db.query(McpServer)
        .filter((McpServer.owner_id == user.id) | (McpServer.is_builtin.is_(True)))
        .order_by(McpServer.is_builtin.desc(), McpServer.id.asc())
        .all()
    )
    return {"items": [mcp_public(s) for s in servers]}


@router.post("")
def create_server(payload: McpIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="请填写 MCP 服务名称")
    transport, command, args, url = _validate_payload(payload)
    server = McpServer(
        owner_id=user.id,
        name=name,
        description=(payload.description or "").strip()[:500],
        transport=transport,
        command=command,
        args_json=args,
        env_enc=encrypt_json({str(k): str(v) for k, v in (payload.env or {}).items() if str(k).strip()}),
        url=url,
        headers_enc=encrypt_json({str(k): str(v) for k, v in (payload.headers or {}).items() if str(k).strip()}),
        enabled=bool(payload.enabled),
        is_builtin=False,
        last_status="unknown",
        last_error="",
        tools_cache_json=[],
        created_at=utcnow(),
        updated_at=utcnow(),
    )
    db.add(server)
    db.commit()
    db.refresh(server)
    return mcp_public(server)


@router.put("/{server_id}")
def update_server(server_id: int, payload: McpIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    server = db.get(McpServer, server_id)
    if not server or (server.owner_id != user.id and not server.is_builtin):
        raise HTTPException(status_code=404, detail="MCP 服务不存在")
    if server.is_builtin:
        raise HTTPException(status_code=403, detail="内置 MCP 服务不可编辑，你可以直接测试连接或将其挂载到智能体")
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="请填写 MCP 服务名称")
    transport, command, args, url = _validate_payload(payload)
    old_fingerprint = (
        server.transport, server.command, list(server.args_json or []), server.url
    )
    server.name = name
    server.description = (payload.description or "").strip()[:500]
    server.transport = transport
    server.command = command
    server.args_json = args
    server.url = url
    server.enabled = bool(payload.enabled)
    set_server_secrets(server, payload.env, payload.headers)
    server.updated_at = utcnow()
    if old_fingerprint != (transport, command, args, url):
        server.tools_cache_json = []
        server.last_status = "unknown"
        server.last_error = ""
    db.commit()
    db.refresh(server)
    return mcp_public(server)


@router.delete("/{server_id}")
def delete_server(server_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    server = db.get(McpServer, server_id)
    if not server or (server.owner_id != user.id and not server.is_builtin):
        raise HTTPException(status_code=404, detail="MCP 服务不存在")
    if server.is_builtin:
        raise HTTPException(status_code=403, detail="内置 MCP 服务不可删除")
    db.delete(server)
    db.commit()
    return {"ok": True}


@router.post("/{server_id}/test")
async def test_server(server_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    server = db.get(McpServer, server_id)
    if not server or (server.owner_id != user.id and not server.is_builtin):
        raise HTTPException(status_code=404, detail="MCP 服务不存在")
    ok, message, _tools = await test_and_cache_server(db, server)
    db.commit()
    db.refresh(server)
    return {"ok": ok, "message": message, "server": mcp_public(server)}
