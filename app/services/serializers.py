"""API serializers shared by routers."""
from __future__ import annotations

from typing import Any

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..models import (
    Agent,
    AgentFavorite,
    AgentLike,
    AgentSubAgent,
    Comment,
    User,
    iso,
)
from .crypto import MASK, decrypt_json
from .graph import graph_from_snapshot

CATEGORIES = ["研究分析", "营销增长", "效率工具", "客户服务", "研发提效", "教育学习", "内容创作", "生活助手", "通用助手"]


def user_public(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "username": user.username,
        "display_name": user.display_name,
        "avatar": user.avatar or "🙂",
        "bio": user.bio or "",
        "created_at": iso(user.created_at),
    }


def agent_counts(db: Session, agent: Agent) -> dict[str, int]:
    likes = db.query(func.count(AgentLike.id)).filter(AgentLike.agent_id == agent.id).scalar() or 0
    favorites = db.query(func.count(AgentFavorite.id)).filter(AgentFavorite.agent_id == agent.id).scalar() or 0
    comments = db.query(func.count(Comment.id)).filter(Comment.agent_id == agent.id).scalar() or 0
    children = (
        db.query(func.count(AgentSubAgent.id)).filter(AgentSubAgent.parent_id == agent.id).scalar() or 0
    )
    return {
        "likes_count": int(likes),
        "favorites_count": int(favorites),
        "comments_count": int(comments),
        "kb_count": len(agent.knowledge_links or []),
        "mcp_count": len(agent.mcp_links or []),
        "child_count": int(children),
    }


def engine_label(agent: Agent) -> str:
    if agent.use_demo:
        return "演示引擎"
    return agent.model or "自动模型"


def has_unpublished_changes(agent: Agent) -> bool:
    if agent.status != "published" or not agent.published_at or not agent.updated_at:
        return False
    return (agent.updated_at - agent.published_at).total_seconds() > 1.5


def serialize_agent(db: Session, agent: Agent, *, owner: User | None = None) -> dict[str, Any]:
    counts = agent_counts(db, agent)
    owner = owner or (db.get(User, agent.owner_id) if agent.owner_id else None)
    return {
        "id": agent.id,
        "name": agent.name,
        "emoji": agent.emoji or "🤖",
        "description": agent.description or "",
        "category": agent.category or "通用助手",
        "tags": list(agent.tags_json or []),
        "system_prompt": agent.system_prompt or "",
        "welcome_message": agent.welcome_message or "",
        "suggested_prompts": list(agent.suggested_prompts_json or []),
        "provider_id": agent.provider_id,
        "model": agent.model or "",
        "use_demo": bool(agent.use_demo),
        "engine": engine_label(agent),
        "temperature": float(agent.temperature if agent.temperature is not None else 0.5),
        "strategy": agent.strategy or "supervisor",
        "status": agent.status,
        "visibility": agent.visibility or "public",
        "slug": agent.slug,
        "knowledge_ids": [link.kb_id for link in agent.knowledge_links or []],
        "mcp_servers": [
            {"server_id": link.server_id, "tools": link.tools_json} for link in agent.mcp_links or []
        ],
        "child_ids": [link.child_id for link in sorted(agent.child_links or [], key=lambda l: (l.position or 0, l.id or 0))],
        "forked_from_id": agent.forked_from_id,
        "fork_count": int(agent.fork_count or 0),
        "views": int(agent.views or 0),
        **counts,
        "owner": user_public(owner) if owner else None,
        "is_owner": True,
        "published_at": iso(agent.published_at),
        "created_at": iso(agent.created_at),
        "updated_at": iso(agent.updated_at),
        "has_unpublished_changes": has_unpublished_changes(agent),
        "share_path": f"/share/{agent.slug}" if agent.slug else None,
    }


def _snapshot_cards(snapshot: dict[str, Any]) -> tuple[list[dict[str, Any]], int]:
    graph = graph_from_snapshot(snapshot)
    meta = snapshot.get("meta") or {}
    kb_names = meta.get("kb_names") or {}
    mcp_names = meta.get("mcp_names") or {}
    cards: list[dict[str, Any]] = []

    def walk(node_id: str, level: int, trail: set[str]) -> None:
        node = graph.node(node_id)
        if not node or node.id in trail or len(cards) >= 40:
            return
        kb_list = [kb_names.get(str(k), "知识库") for k in node.knowledge_ids]
        mcp_list = [mcp_names.get(str(m["server_id"]), "MCP 服务") for m in node.mcp_servers]
        cards.append(
            {
                "id": node.id,
                "name": node.name,
                "emoji": node.emoji,
                "description": node.description,
                "strategy": node.strategy,
                "level": level,
                "is_root": level == 0 and node.id == graph.root_id,
                "knowledge_names": kb_list,
                "mcp_names": mcp_list,
                "child_ids": node.children,
                "engine": "演示引擎" if node.use_demo else (node.model or "自动模型"),
            }
        )
        for child_id in node.children:
            walk(child_id, level + 1, trail | {node.id})

    walk(graph.root_id, 0, set())
    cards.sort(key=lambda c: (c["level"], 0 if c["is_root"] else 1))
    return cards, len(graph.nodes)


def public_agent_detail(db: Session, agent: Agent, viewer: User | None = None) -> dict[str, Any]:
    snapshot = agent.published_snapshot_json if isinstance(agent.published_snapshot_json, dict) else {}
    counts = agent_counts(db, agent)
    owner = db.get(User, agent.owner_id)
    cards, total_agents = _snapshot_cards(snapshot) if snapshot else ([], 0)
    root_node = next((c for c in cards if c.get("is_root")), None)
    if root_node is None:
        root_node = {
            "id": str(agent.id),
            "name": agent.name,
            "emoji": agent.emoji,
            "description": agent.description,
            "knowledge_names": [],
            "mcp_names": [],
            "engine": engine_label(agent),
        }
    liked = False
    favorited = False
    if viewer is not None:
        liked = (
            db.query(AgentLike.id)
            .filter(AgentLike.user_id == viewer.id, AgentLike.agent_id == agent.id)
            .first()
            is not None
        )
        favorited = (
            db.query(AgentFavorite.id)
            .filter(AgentFavorite.user_id == viewer.id, AgentFavorite.agent_id == agent.id)
            .first()
            is not None
        )
    return {
        "id": agent.id,
        "slug": agent.slug,
        "name": agent.name,
        "emoji": agent.emoji,
        "description": agent.description,
        "category": agent.category,
        "tags": list(agent.tags_json or []),
        "visibility": agent.visibility or "public",
        "welcome_message": agent.welcome_message or "",
        "suggested_prompts": list(root_node.get("suggested_prompts") or []) or list(_snapshot_prompts(snapshot)),
        "strategy": root_node.get("strategy") or "supervisor",
        "engine": root_node.get("engine") or engine_label(agent),
        "owner": user_public(owner) if owner else None,
        "is_owner": bool(viewer and viewer.id == agent.owner_id),
        "forked_from_id": agent.forked_from_id,
        "fork_count": int(agent.fork_count or 0),
        "views": int(agent.views or 0),
        **counts,
        "liked": liked,
        "favorited": favorited,
        "published_at": iso(agent.published_at),
        "updated_at": iso(agent.updated_at),
        "created_at": iso(agent.created_at),
        "agents": cards,
        "agent_count": total_agents or 1,
        "knowledge_count": len({k for c in cards for k in c.get("knowledge_names", [])}),
        "mcp_count": len({m for c in cards for m in c.get("mcp_names", [])}),
        "has_sub_agents": any(not c.get("is_root") for c in cards),
        "share_path": f"/share/{agent.slug}",
    }


def _snapshot_prompts(snapshot: dict[str, Any]) -> list[str]:
    root_id = str(snapshot.get("root_id") or "")
    raw = (snapshot.get("agents") or {}).get(root_id) or {}
    return list(raw.get("suggested_prompts") or [])


def community_card(db: Session, agent: Agent) -> dict[str, Any]:
    counts = agent_counts(db, agent)
    owner = db.get(User, agent.owner_id)
    snapshot = agent.published_snapshot_json if isinstance(agent.published_snapshot_json, dict) else {}
    meta = snapshot.get("meta") or {}
    agent_count = int(meta.get("agent_count") or len(snapshot.get("agents") or {}) or 1)
    hot_score = (
        counts["likes_count"] * 4
        + counts["favorites_count"] * 3
        + int(agent.fork_count or 0) * 5
        + counts["comments_count"] * 2
        + int(agent.views or 0) * 0.02
    )
    return {
        "id": agent.id,
        "slug": agent.slug,
        "name": agent.name,
        "emoji": agent.emoji,
        "description": agent.description,
        "category": agent.category,
        "tags": list(agent.tags_json or []),
        "owner": user_public(owner) if owner else None,
        "fork_count": int(agent.fork_count or 0),
        "views": int(agent.views or 0),
        **counts,
        "agent_count": agent_count,
        "engine": "演示引擎" if agent.use_demo else (agent.model or "自动模型"),
        "published_at": iso(agent.published_at),
        "created_at": iso(agent.created_at),
        "hot_score": round(hot_score, 2),
    }


def knowledge_summary(db: Session, kb) -> dict[str, Any]:
    from ..models import Chunk, Document

    doc_count = db.query(func.count(Document.id)).filter(Document.kb_id == kb.id).scalar() or 0
    chunk_count = db.query(func.count(Chunk.id)).filter(Chunk.kb_id == kb.id).scalar() or 0
    return {
        "id": kb.id,
        "name": kb.name,
        "description": kb.description or "",
        "emoji": kb.emoji or "📚",
        "kind": kb.kind or "internal",
        "provider": kb.provider or "internal",
        "endpoint": kb.endpoint or "",
        "dataset_id": kb.dataset_id or "",
        "has_api_key": bool(kb.api_key_enc),
        "doc_count": int(doc_count),
        "chunk_count": int(chunk_count),
        "created_at": iso(kb.created_at),
        "updated_at": iso(kb.updated_at),
    }


def provider_public(provider) -> dict[str, Any]:
    return {
        "id": provider.id,
        "name": provider.name,
        "base_url": provider.base_url,
        "has_api_key": bool(provider.api_key_enc),
        "api_key_masked": MASK if provider.api_key_enc else "",
        "models": list(provider.models_json or []),
        "default_model": provider.default_model or "",
        "note": provider.note or "",
        "created_at": iso(provider.created_at),
        "updated_at": iso(provider.updated_at),
    }


def mcp_public(server) -> dict[str, Any]:
    env = decrypt_json(server.env_enc)
    headers = decrypt_json(server.headers_enc)
    tools = [t for t in (server.tools_cache_json or []) if isinstance(t, dict)]
    return {
        "id": server.id,
        "name": server.name,
        "description": server.description or "",
        "transport": server.transport or "stdio",
        "command": server.command or "",
        "args": list(server.args_json or []),
        "url": server.url or "",
        "env": {k: MASK for k in env.keys()},
        "headers": {k: MASK for k in headers.keys()},
        "enabled": bool(server.enabled),
        "is_builtin": bool(server.is_builtin),
        "last_status": server.last_status or "unknown",
        "last_error": server.last_error or "",
        "tools": tools,
        "tool_count": len(tools),
        "last_connected_at": iso(server.last_connected_at),
        "created_at": iso(server.created_at),
    }
