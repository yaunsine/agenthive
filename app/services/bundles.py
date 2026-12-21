"""Publishing bundles: build snapshots, export/import, fork and duplicate agents."""
from __future__ import annotations

import json
import re
import secrets
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from ..models import (
    Agent,
    AgentKnowledge,
    AgentMCP,
    AgentSubAgent,
    Document,
    KnowledgeBase,
    McpServer,
)
from .crypto import decrypt_json
from .graph import build_snapshot, load_live_graph
from .knowledge import add_document

BUNDLE_FORMAT = "agenthive.bundle"
BUNDLE_VERSION = 1
MAX_BUNDLE_AGENTS = 80
MAX_BUNDLE_DOCS = 400
MAX_DOC_CHARS = 2_000_000


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def slugify_base(text: str, fallback: str = "agent") -> str:
    raw = (text or "").strip().lower()
    raw = re.sub(r"[^a-z0-9]+", "-", raw).strip("-")
    raw = re.sub(r"-{2,}", "-", raw)
    if len(raw) < 3:
        raw = f"{fallback}-{secrets.token_hex(2)}"
    return raw[:56].strip("-") or f"{fallback}-{secrets.token_hex(3)}"


def make_unique_slug(db: Session, desired: str, agent_id: int | None = None, fallback: str = "agent") -> str:
    base = slugify_base(desired, fallback)
    candidate = base
    counter = 2
    while True:
        exists = db.query(Agent).filter(Agent.slug == candidate)
        if agent_id is not None:
            exists = exists.filter(Agent.id != agent_id)
        if not exists.first():
            return candidate
        candidate = f"{base[:56]}-{counter}"
        counter += 1


def collect_resource_ids(snapshot: dict[str, Any]) -> tuple[list[int], list[int]]:
    kb_ids: list[int] = []
    mcp_ids: list[int] = []
    for raw in (snapshot.get("agents") or {}).values():
        for kb_id in raw.get("knowledge_ids") or []:
            try:
                value = int(kb_id)
            except (TypeError, ValueError):
                continue
            if value not in kb_ids:
                kb_ids.append(value)
        for item in raw.get("mcp_servers") or []:
            if not isinstance(item, dict):
                continue
            try:
                value = int(item.get("server_id"))
            except (TypeError, ValueError):
                continue
            if value not in mcp_ids:
                mcp_ids.append(value)
    return kb_ids, mcp_ids


def build_bundle(db: Session, snapshot: dict[str, Any]) -> dict[str, Any]:
    """Collect a snapshot plus all resources it needs into a portable bundle (no secrets)."""
    kb_ids, mcp_ids = collect_resource_ids(snapshot)
    kbs: list[dict[str, Any]] = []
    for kb_id in kb_ids:
        kb = db.get(KnowledgeBase, kb_id)
        if not kb:
            continue
        item: dict[str, Any] = {
            "old_id": kb.id,
            "name": kb.name,
            "description": kb.description or "",
            "emoji": kb.emoji or "📚",
            "kind": kb.kind or "internal",
            "provider": kb.provider or "internal",
            "endpoint": kb.endpoint or "",
            "dataset_id": kb.dataset_id or "",
            "documents": [],
        }
        if kb.kind == "internal":
            docs = db.query(Document).filter(Document.kb_id == kb.id).order_by(Document.id.asc()).all()
            for doc in docs[:MAX_BUNDLE_DOCS]:
                content = (doc.content or "")[:MAX_DOC_CHARS]
                if not content.strip():
                    continue
                item["documents"].append(
                    {
                        "name": doc.name,
                        "source_type": doc.source_type or "text",
                        "mime": doc.mime or "text/plain",
                        "content": content,
                    }
                )
        kbs.append(item)

    servers: list[dict[str, Any]] = []
    for sid in mcp_ids:
        server = db.get(McpServer, sid)
        if not server:
            continue
        servers.append(
            {
                "old_id": server.id,
                "name": server.name,
                "description": server.description or "",
                "transport": server.transport or "stdio",
                "command": server.command or "",
                "args": list(server.args_json or []),
                "url": server.url or "",
                "env": {str(k): "" for k in decrypt_json(server.env_enc).keys()},
                "headers": {str(k): "" for k in decrypt_json(server.headers_enc).keys()},
                "is_builtin": bool(server.is_builtin),
                "builtin_name": server.name if server.is_builtin else None,
            }
        )

    return {
        "format": BUNDLE_FORMAT,
        "version": BUNDLE_VERSION,
        "exported_at": _now_iso(),
        "generator": "AgentHive 1.0",
        "snapshot": snapshot,
        "knowledge_bases": kbs,
        "mcp_servers": servers,
    }


def _validate_bundle(bundle: Any) -> dict[str, Any]:
    if not isinstance(bundle, dict):
        raise ValueError("导入文件格式不正确：应为 JSON 对象")
    if bundle.get("format") != BUNDLE_FORMAT:
        raise ValueError("不是有效的 AgentHive 分享包（format 字段不匹配）")
    try:
        version = int(bundle.get("version") or 0)
    except (TypeError, ValueError):
        version = 0
    if version != BUNDLE_VERSION:
        raise ValueError(f"不支持的分享包版本：{version}")
    snapshot = bundle.get("snapshot")
    if not isinstance(snapshot, dict) or not isinstance(snapshot.get("agents"), dict) or not snapshot["agents"]:
        raise ValueError("分享包缺少有效的智能体配置")
    if len(snapshot["agents"]) > MAX_BUNDLE_AGENTS:
        raise ValueError(f"分享包中的智能体数量超过上限（{MAX_BUNDLE_AGENTS}）")
    root_id = str(snapshot.get("root_id") or "")
    if root_id not in {str(k) for k in snapshot["agents"].keys()} | {str(v.get("id")) for v in snapshot["agents"].values() if isinstance(v, dict)}:
        raise ValueError("分享包缺少主智能体")
    return bundle


def _normalize_snapshot(snapshot: dict[str, Any]) -> dict[str, Any]:
    """Ensure node keys and IDs are consistent strings before materialising."""
    agents: dict[str, Any] = {}
    id_map: dict[str, str] = {}
    for key, raw in snapshot["agents"].items():
        if not isinstance(raw, dict):
            continue
        old_key = str(raw.get("id", key))
        id_map[str(key)] = old_key
        id_map[old_key] = old_key
        raw = dict(raw)
        raw["id"] = old_key
        agents[old_key] = raw
    for raw in agents.values():
        raw["children"] = [id_map.get(str(c), str(c)) for c in (raw.get("children") or [])]
    root_id = id_map.get(str(snapshot.get("root_id")), str(snapshot.get("root_id")))
    return {
        "version": 1,
        "root_id": root_id,
        "agents": agents,
        "meta": snapshot.get("meta") or {},
        "generated_at": snapshot.get("generated_at") or _now_iso(),
    }


def import_bundle(
    db: Session,
    user_id: int,
    bundle: dict[str, Any],
    *,
    forked_from_id: int | None = None,
) -> Agent:
    """Materialise a portable bundle into a user's workspace.

    Internal knowledge bases are copied (documents + chunks rebuilt). External
    knowledge bases and user-defined MCP servers are cloned without secrets and
    must be reconnected by the importer.
    """
    bundle = _validate_bundle(bundle)
    snapshot = _normalize_snapshot(bundle["snapshot"])
    raw_nodes: dict[str, dict[str, Any]] = snapshot["agents"]
    root_old = snapshot["root_id"]
    if root_old not in raw_nodes:
        raise ValueError("分享包缺少主智能体")

    kb_defs = bundle.get("knowledge_bases") if isinstance(bundle.get("knowledge_bases"), list) else []
    mcp_defs = bundle.get("mcp_servers") if isinstance(bundle.get("mcp_servers"), list) else []

    total_docs = sum(len(item.get("documents") or []) for item in kb_defs if isinstance(item, dict) and item.get("kind", "internal") == "internal")
    if total_docs > MAX_BUNDLE_DOCS:
        raise ValueError(f"分享包中的文档数量超过上限（{MAX_BUNDLE_DOCS}）")

    now = _now()
    kb_map: dict[int, int] = {}
    created_kbs: list[KnowledgeBase] = []
    created_mcps: list[McpServer] = []
    for item in kb_defs:
        if not isinstance(item, dict):
            continue
        try:
            old_id = int(item.get("old_id"))
        except (TypeError, ValueError):
            continue
        kind = "external" if item.get("kind") == "external" else "internal"
        provider = item.get("provider") if kind == "external" else "internal"
        if provider not in ("ragflow", "dify"):
            provider = "ragflow" if kind == "external" else "internal"
        description = str(item.get("description") or "")[:480]
        if kind == "external":
            suffix = "（来自分享副本，请重新配置访问密钥）"
            description = (description + suffix)[:500]
        kb = KnowledgeBase(
            owner_id=user_id,
            name=str(item.get("name") or "导入的知识库")[:100],
            description=description,
            emoji=str(item.get("emoji") or "📚")[:16],
            kind=kind,
            provider=provider,
            endpoint=str(item.get("endpoint") or "")[:400] if kind == "external" else "",
            dataset_id=str(item.get("dataset_id") or "")[:200] if kind == "external" else "",
            api_key_enc=None,
            created_at=now,
            updated_at=now,
        )
        db.add(kb)
        db.flush()
        created_kbs.append(kb)
        kb_map[old_id] = kb.id
        if kind == "internal":
            docs = item.get("documents") if isinstance(item.get("documents"), list) else []
            for doc in docs[:MAX_BUNDLE_DOCS]:
                if not isinstance(doc, dict):
                    continue
                content = str(doc.get("content") or "")[:MAX_DOC_CHARS]
                if not content.strip():
                    continue
                add_document(
                    db,
                    kb,
                    name=str(doc.get("name") or "导入文档")[:240],
                    content=content,
                    source_type=str(doc.get("source_type") or "text")[:20],
                    mime=str(doc.get("mime") or "text/plain")[:100],
                )

    mcp_map: dict[int, int] = {}
    for item in mcp_defs:
        if not isinstance(item, dict):
            continue
        try:
            old_id = int(item.get("old_id"))
        except (TypeError, ValueError):
            continue
        if item.get("is_builtin"):
            name = str(item.get("builtin_name") or item.get("name") or "").strip()
            builtin = (
                db.query(McpServer)
                .filter(McpServer.is_builtin.is_(True), McpServer.name == name)
                .first()
            )
            if builtin:
                mcp_map[old_id] = builtin.id
                continue
        from .crypto import encrypt_json

        server = McpServer(
            owner_id=user_id,
            name=str(item.get("name") or "导入的 MCP 服务")[:100],
            description=(str(item.get("description") or "") + "（来自分享副本，请检查配置并测试连接后启用）")[:500],
            transport=item.get("transport") if item.get("transport") in ("stdio", "streamable_http", "sse") else "stdio",
            command=str(item.get("command") or "")[:300],
            args_json=[str(a) for a in (item.get("args") or [])][:40],
            env_enc=encrypt_json({str(k): "" for k in (item.get("env") or {}).keys()}),
            url=str(item.get("url") or "")[:500],
            headers_enc=encrypt_json({str(k): "" for k in (item.get("headers") or {}).keys()}),
            enabled=False,
            is_builtin=False,
            last_status="needs_setup",
            last_error="来自分享副本：请补全环境变量/请求头后测试连接并启用",
            tools_cache_json=[],
            created_at=now,
            updated_at=now,
        )
        db.add(server)
        db.flush()
        created_mcps.append(server)
        mcp_map[old_id] = server.id

    # Create all agents first, then wire resources and hierarchy.
    new_ids: dict[str, int] = {}
    new_agents: dict[str, Agent] = {}
    for old_id, raw in raw_nodes.items():
        use_demo = bool(raw.get("use_demo", True))
        model = "" if use_demo else str(raw.get("model") or "")[:120]
        strategy = raw.get("strategy") if raw.get("strategy") in ("supervisor", "pipeline") else "supervisor"
        try:
            temperature = float(raw.get("temperature") if raw.get("temperature") is not None else 0.5)
        except (TypeError, ValueError):
            temperature = 0.5
        agent = Agent(
            owner_id=user_id,
            name=str(raw.get("name") or "未命名智能体")[:100],
            emoji=str(raw.get("emoji") or "🤖")[:16],
            description=str(raw.get("description") or "")[:600],
            category=str(raw.get("category") or "通用助手")[:40],
            tags_json=[str(t)[:20] for t in (raw.get("tags") or [])][:8],
            system_prompt=str(raw.get("system_prompt") or ""),
            welcome_message=str(raw.get("welcome_message") or "")[:2000],
            suggested_prompts_json=[str(p)[:200] for p in (raw.get("suggested_prompts") or [])][:6],
            provider_id=None,
            model=model,
            use_demo=use_demo,
            temperature=max(0.0, min(1.5, temperature)),
            strategy=strategy,
            status="draft",
            visibility="public",
            slug=None,
            published_snapshot_json=None,
            published_at=None,
            forked_from_id=forked_from_id if old_id == root_old else None,
            fork_count=0,
            views=0,
            created_at=now,
            updated_at=now,
        )
        db.add(agent)
        db.flush()
        new_ids[old_id] = agent.id
        new_agents[old_id] = agent

    # Everything copied for this bundle is owned by the new root agent:
    # deleting that root later cleans up its private copies as well.
    root_agent = new_agents[root_old]
    for old_id, agent in new_agents.items():
        if old_id != root_old:
            agent.cloned_root_id = root_agent.id
    for kb in created_kbs:
        kb.cloned_root_id = root_agent.id
    for server in created_mcps:
        server.cloned_root_id = root_agent.id

    for old_id, raw in raw_nodes.items():
        agent = new_agents[old_id]
        seen_kb: set[int] = set()
        for old_kb in raw.get("knowledge_ids") or []:
            try:
                mapped = kb_map.get(int(old_kb))
            except (TypeError, ValueError):
                mapped = None
            if mapped and mapped not in seen_kb:
                seen_kb.add(mapped)
                db.add(AgentKnowledge(agent_id=agent.id, kb_id=mapped))
        seen_mcp: set[int] = set()
        for link in raw.get("mcp_servers") or []:
            if not isinstance(link, dict):
                continue
            try:
                mapped = mcp_map.get(int(link.get("server_id")))
            except (TypeError, ValueError):
                mapped = None
            if mapped and mapped not in seen_mcp:
                seen_mcp.add(mapped)
                tools = link.get("tools")
                if tools is not None:
                    tools = [str(t) for t in tools if isinstance(t, str)] if isinstance(tools, list) else None
                db.add(AgentMCP(agent_id=agent.id, server_id=mapped, tools_json=tools))
        position = 0
        for child_old in raw.get("children") or []:
            child_new = new_ids.get(str(child_old))
            if child_new and child_new != agent.id:
                db.add(AgentSubAgent(parent_id=agent.id, child_id=child_new, position=position))
                position += 1

    db.flush()
    return new_agents[root_old]


def export_bundle_for_agent(db: Session, agent: Agent) -> dict[str, Any]:
    snapshot = build_snapshot(db, agent)
    return build_bundle(db, snapshot)


def fork_published(db: Session, user_id: int, original: Agent) -> Agent:
    snapshot = original.published_snapshot_json
    if original.status != "published" or not isinstance(snapshot, dict):
        raise ValueError("该智能体尚未发布，无法复制")
    _validate_bundle({"format": BUNDLE_FORMAT, "version": BUNDLE_VERSION, "snapshot": snapshot})
    bundle = build_bundle(db, snapshot)
    new_agent = import_bundle(db, user_id, bundle, forked_from_id=original.id)
    original.fork_count = int(original.fork_count or 0) + 1
    return new_agent


def duplicate_agent(db: Session, user_id: int, agent: Agent) -> Agent:
    snapshot = build_snapshot(db, agent)
    bundle = build_bundle(db, snapshot)
    new_agent = import_bundle(db, user_id, bundle)
    new_agent.forked_from_id = None
    return new_agent
