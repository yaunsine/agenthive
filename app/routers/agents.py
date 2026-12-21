"""Agent design, publishing, export/import routes."""
from __future__ import annotations

import json
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    Agent,
    AgentKnowledge,
    AgentMCP,
    AgentSubAgent,
    KnowledgeBase,
    McpServer,
    Provider,
    User,
    utcnow,
)
from ..services.bundles import (
    duplicate_agent,
    export_bundle_for_agent,
    import_bundle,
    make_unique_slug,
)
from ..services.graph import build_snapshot
from ..services.serializers import serialize_agent
from .deps import get_current_user

router = APIRouter(prefix="/api/agents", tags=["agents"])

SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$")


class McpLinkIn(BaseModel):
    server_id: int
    tools: list[str] | None = None


class AgentIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    emoji: str | None = Field(default="🤖", max_length=8)
    description: str | None = Field(default="", max_length=600)
    category: str | None = Field(default="通用助手", max_length=40)
    tags: list[str] = Field(default_factory=list)
    system_prompt: str | None = ""
    welcome_message: str | None = Field(default="", max_length=2000)
    suggested_prompts: list[str] = Field(default_factory=list)
    provider_id: int | None = None
    model: str | None = Field(default="", max_length=120)
    use_demo: bool = True
    temperature: float = 0.5
    strategy: str = "supervisor"
    knowledge_ids: list[int] = Field(default_factory=list)
    mcp_servers: list[McpLinkIn] = Field(default_factory=list)
    child_ids: list[int] = Field(default_factory=list)


class PublishIn(BaseModel):
    slug: str | None = Field(default=None, max_length=80)
    visibility: str | None = None


class ImportIn(BaseModel):
    bundle: dict[str, Any]


def _clean_list(items: list[str], limit: int, max_len: int) -> list[str]:
    result: list[str] = []
    for item in items or []:
        value = str(item).strip()[:max_len]
        if value and value not in result:
            result.append(value)
    return result[:limit]


def _get_owned_agent(db: Session, agent_id: int, user_id: int) -> Agent:
    agent = db.get(Agent, agent_id)
    if not agent or agent.owner_id != user_id:
        raise HTTPException(status_code=404, detail="智能体不存在")
    return agent


def _validate_relations(db: Session, user: User, payload: AgentIn, agent_id: int | None) -> dict[str, Any]:
    if payload.strategy not in ("supervisor", "pipeline"):
        raise HTTPException(status_code=400, detail="协作策略仅支持 supervisor（主管调度）或 pipeline（流水线）")

    knowledge_ids: list[int] = []
    for kb_id in payload.knowledge_ids:
        if kb_id in knowledge_ids:
            continue
        kb = db.get(KnowledgeBase, kb_id)
        if not kb or kb.owner_id != user.id:
            raise HTTPException(status_code=400, detail=f"知识库 #{kb_id} 不存在或不属于当前账号")
        knowledge_ids.append(kb_id)
    if len(knowledge_ids) > 12:
        raise HTTPException(status_code=400, detail="单个智能体最多挂载 12 个知识库")

    mcp_links: list[dict[str, Any]] = []
    seen_servers: set[int] = set()
    for link in payload.mcp_servers:
        if link.server_id in seen_servers:
            continue
        server = db.get(McpServer, link.server_id)
        if not server or (not server.is_builtin and server.owner_id != user.id):
            raise HTTPException(status_code=400, detail=f"MCP 服务 #{link.server_id} 不存在或无权使用")
        seen_servers.add(link.server_id)
        tools = None if link.tools is None else _clean_list(link.tools, 60, 120)
        mcp_links.append({"server_id": server.id, "tools": tools})
    if len(mcp_links) > 12:
        raise HTTPException(status_code=400, detail="单个智能体最多挂载 12 个 MCP 服务")

    child_ids: list[int] = []
    for cid in payload.child_ids:
        if cid in child_ids:
            continue
        if agent_id is not None and cid == agent_id:
            raise HTTPException(status_code=400, detail="不能把智能体设置为自己的子智能体")
        child = db.get(Agent, cid)
        if not child or child.owner_id != user.id:
            raise HTTPException(status_code=400, detail=f"子智能体 #{cid} 不存在或不属于当前账号")
        child_ids.append(cid)
    if len(child_ids) > 12:
        raise HTTPException(status_code=400, detail="单个主管智能体最多管理 12 个子智能体")

    # Cycle detection: walk descendants of each prospective child.
    if agent_id is not None and child_ids:
        stack = list(child_ids)
        visited: set[int] = set()
        while stack:
            current = stack.pop()
            if current == agent_id:
                raise HTTPException(status_code=400, detail="检测到循环上下级关系：子智能体不能直接或间接包含当前智能体")
            if current in visited:
                continue
            visited.add(current)
            links = db.query(AgentSubAgent.child_id).filter(AgentSubAgent.parent_id == current).all()
            stack.extend(row[0] for row in links)

    provider_id = payload.provider_id
    use_demo = bool(payload.use_demo)
    if use_demo:
        provider_id = None
    elif provider_id is not None:
        provider = db.get(Provider, provider_id)
        if not provider or provider.owner_id != user.id:
            raise HTTPException(status_code=400, detail="所选模型服务商不存在或不属于当前账号")

    return {
        "name": payload.name.strip(),
        "emoji": (payload.emoji or "🤖").strip()[:8] or "🤖",
        "description": (payload.description or "").strip()[:600],
        "category": (payload.category or "通用助手").strip()[:40] or "通用助手",
        "tags_json": _clean_list(payload.tags, 8, 20),
        "system_prompt": (payload.system_prompt or "").strip(),
        "welcome_message": (payload.welcome_message or "").strip()[:2000],
        "suggested_prompts_json": _clean_list(payload.suggested_prompts, 6, 200),
        "provider_id": provider_id,
        "model": (payload.model or "").strip()[:120] if not use_demo else "",
        "use_demo": use_demo,
        "temperature": max(0.0, min(1.5, float(payload.temperature if payload.temperature is not None else 0.5))),
        "strategy": payload.strategy,
        "_knowledge_ids": knowledge_ids,
        "_mcp_links": mcp_links,
        "_child_ids": child_ids,
    }


def _write_links(db: Session, agent: Agent, data: dict[str, Any]) -> None:
    db.query(AgentKnowledge).filter(AgentKnowledge.agent_id == agent.id).delete(synchronize_session=False)
    db.query(AgentMCP).filter(AgentMCP.agent_id == agent.id).delete(synchronize_session=False)
    db.query(AgentSubAgent).filter(AgentSubAgent.parent_id == agent.id).delete(synchronize_session=False)
    db.flush()
    for kb_id in data["_knowledge_ids"]:
        db.add(AgentKnowledge(agent_id=agent.id, kb_id=kb_id))
    for link in data["_mcp_links"]:
        db.add(AgentMCP(agent_id=agent.id, server_id=link["server_id"], tools_json=link["tools"]))
    for position, child_id in enumerate(data["_child_ids"]):
        db.add(AgentSubAgent(parent_id=agent.id, child_id=child_id, position=position))


def _assign_fields(agent: Agent, data: dict[str, Any]) -> None:
    for key, value in data.items():
        if not key.startswith("_"):
            setattr(agent, key, value)


@router.get("")
def list_agents(
    status: str | None = None,
    q: str | None = None,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(Agent).filter(Agent.owner_id == user.id)
    if status in ("draft", "published"):
        query = query.filter(Agent.status == status)
    agents = query.order_by(Agent.updated_at.desc(), Agent.id.desc()).all()
    if q and q.strip():
        needle = q.strip().lower()
        agents = [
            a
            for a in agents
            if needle in (a.name or "").lower()
            or needle in (a.description or "").lower()
            or needle in " ".join(a.tags_json or []).lower()
        ]
    return {"items": [serialize_agent(db, a, owner=user) for a in agents]}


@router.post("")
def create_agent(payload: AgentIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="请填写智能体名称")
    data = _validate_relations(db, user, payload, None)
    now = utcnow()
    agent = Agent(
        owner_id=user.id,
        status="draft",
        visibility="public",
        fork_count=0,
        views=0,
        created_at=now,
        updated_at=now,
    )
    _assign_fields(agent, data)
    db.add(agent)
    db.flush()
    _write_links(db, agent, data)
    db.commit()
    db.expire_all()
    fresh = db.get(Agent, agent.id)
    return serialize_agent(db, fresh, owner=user)


@router.post("/import")
def import_agent(payload: ImportIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        agent = import_bundle(db, user.id, payload.bundle)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.commit()
    db.expire_all()
    fresh = db.get(Agent, agent.id)
    return serialize_agent(db, fresh, owner=user)


@router.get("/{agent_id}")
def get_agent(agent_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = _get_owned_agent(db, agent_id, user.id)
    return serialize_agent(db, agent, owner=user)


@router.put("/{agent_id}")
def update_agent(agent_id: int, payload: AgentIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = _get_owned_agent(db, agent_id, user.id)
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="请填写智能体名称")
    data = _validate_relations(db, user, payload, agent.id)
    _assign_fields(agent, data)
    agent.updated_at = utcnow()
    _write_links(db, agent, data)
    db.commit()
    db.expire_all()
    fresh = db.get(Agent, agent.id)
    return serialize_agent(db, fresh, owner=user)


@router.delete("/{agent_id}")
def delete_agent(agent_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = _get_owned_agent(db, agent_id, user.id)
    # Copies created together with this agent (fork / import / duplicate): child
    # agents, internal KBs and cloned MCP servers are private to this tree and
    # removed alongside their root so no orphans are left in the workspace.
    clone_agents = db.query(Agent).filter(Agent.cloned_root_id == agent.id).all()
    clone_ids = [a.id for a in clone_agents]
    all_ids = [agent.id] + clone_ids
    # Remove references from other agents that used any of these as a sub-agent.
    db.query(AgentSubAgent).filter(AgentSubAgent.child_id.in_(all_ids)).delete(synchronize_session=False)
    db.query(AgentSubAgent).filter(AgentSubAgent.parent_id.in_(all_ids)).delete(synchronize_session=False)
    for clone in clone_agents:
        db.delete(clone)
    db.flush()
    db.delete(agent)
    db.flush()
    for kb in db.query(KnowledgeBase).filter(KnowledgeBase.cloned_root_id == agent_id, KnowledgeBase.owner_id == user.id).all():
        db.delete(kb)
    for server in db.query(McpServer).filter(McpServer.cloned_root_id == agent_id, McpServer.owner_id == user.id).all():
        db.delete(server)
    db.commit()
    return {"ok": True}


@router.post("/{agent_id}/publish")
def publish_agent(agent_id: int, payload: PublishIn | None = None, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = _get_owned_agent(db, agent_id, user.id)
    if not (agent.name or "").strip():
        raise HTTPException(status_code=400, detail="请先填写智能体名称")
    if not (agent.system_prompt or "").strip() and not (agent.description or "").strip():
        raise HTTPException(status_code=400, detail="请至少填写智能体描述或系统提示词，让体验者了解它的能力")
    desired_slug = ((payload.slug if payload else None) or "").strip().lower()
    if desired_slug:
        if not SLUG_RE.match(desired_slug) or "--" in desired_slug:
            raise HTTPException(status_code=400, detail="分享短链仅支持 3-64 位小写字母、数字和连字符，且不能以连字符开头或结尾")
        existing = db.query(Agent).filter(Agent.slug == desired_slug, Agent.id != agent.id).first()
        if existing:
            raise HTTPException(status_code=409, detail="该分享短链已被占用，请换一个")
        slug = desired_slug
    elif agent.slug:
        slug = agent.slug
    else:
        slug = make_unique_slug(db, agent.name, agent.id, fallback="agent")
    visibility = (payload.visibility if payload else None) or agent.visibility or "public"
    if visibility not in ("public", "unlisted"):
        raise HTTPException(status_code=400, detail="可见范围仅支持 public（社区公开）或 unlisted（仅链接可见）")
    agent.slug = slug
    agent.visibility = visibility
    agent.status = "published"
    db.flush()
    db.expire_all()
    fresh = db.get(Agent, agent.id)
    now = utcnow()
    fresh.published_snapshot_json = build_snapshot(db, fresh)
    fresh.published_at = now
    fresh.updated_at = now
    db.commit()
    db.expire_all()
    fresh = db.get(Agent, agent.id)
    return serialize_agent(db, fresh, owner=user)


@router.post("/{agent_id}/unpublish")
def unpublish_agent(agent_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = _get_owned_agent(db, agent_id, user.id)
    agent.status = "draft"
    agent.published_at = None
    agent.published_snapshot_json = None
    agent.updated_at = utcnow()
    db.commit()
    db.expire_all()
    fresh = db.get(Agent, agent.id)
    return serialize_agent(db, fresh, owner=user)


@router.post("/{agent_id}/duplicate")
def duplicate_agent_route(agent_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = _get_owned_agent(db, agent_id, user.id)
    try:
        copy = duplicate_agent(db, user.id, agent)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.commit()
    db.expire_all()
    fresh = db.get(Agent, copy.id)
    return serialize_agent(db, fresh, owner=user)


@router.get("/{agent_id}/export")
def export_agent(agent_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = _get_owned_agent(db, agent_id, user.id)
    bundle = export_bundle_for_agent(db, agent)
    body = json.dumps(bundle, ensure_ascii=False, indent=2)
    filename = f"agenthive-agent-{agent.id}.agenthive.json"
    return Response(
        content=body.encode("utf-8"),
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
