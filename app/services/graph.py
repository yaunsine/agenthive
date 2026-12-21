"""Agent graph loading / snapshot helpers shared by runtime, publishing and APIs."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.orm import Session

from ..models import Agent, AgentKnowledge, AgentMCP, AgentSubAgent, KnowledgeBase, McpServer


@dataclass
class NodeConfig:
    id: str
    name: str
    emoji: str = "🤖"
    description: str = ""
    category: str = "通用助手"
    tags: list[str] = field(default_factory=list)
    system_prompt: str = ""
    welcome_message: str = ""
    suggested_prompts: list[str] = field(default_factory=list)
    provider_id: int | None = None
    model: str = ""
    use_demo: bool = True
    temperature: float = 0.5
    strategy: str = "supervisor"
    children: list[str] = field(default_factory=list)
    knowledge_ids: list[int] = field(default_factory=list)
    mcp_servers: list[dict[str, Any]] = field(default_factory=list)
    owner_id: int | None = None
    slug: str | None = None


@dataclass
class AgentGraph:
    root_id: str
    nodes: dict[str, NodeConfig]

    def node(self, node_id: str) -> NodeConfig | None:
        return self.nodes.get(str(node_id))

    def descendants(self, node_id: str) -> set[str]:
        seen: set[str] = set()
        stack = list(self.nodes[str(node_id)].children) if str(node_id) in self.nodes else []
        while stack:
            cid = str(stack.pop())
            if cid in seen or cid == str(node_id):
                continue
            seen.add(cid)
            child = self.nodes.get(cid)
            if child:
                stack.extend(child.children)
        return seen


def node_from_agent(agent: Agent) -> NodeConfig:
    return NodeConfig(
        id=str(agent.id),
        name=agent.name,
        emoji=agent.emoji or "🤖",
        description=agent.description or "",
        category=agent.category or "通用助手",
        tags=list(agent.tags_json or []),
        system_prompt=agent.system_prompt or "",
        welcome_message=agent.welcome_message or "",
        suggested_prompts=list(agent.suggested_prompts_json or []),
        provider_id=agent.provider_id,
        model=agent.model or "",
        use_demo=bool(agent.use_demo),
        temperature=float(agent.temperature if agent.temperature is not None else 0.5),
        strategy=agent.strategy or "supervisor",
        children=[str(link.child_id) for link in sorted(agent.child_links, key=lambda l: (l.position or 0, l.id or 0))],
        knowledge_ids=[link.kb_id for link in agent.knowledge_links],
        mcp_servers=[{"server_id": link.server_id, "tools": link.tools_json} for link in agent.mcp_links],
        owner_id=agent.owner_id,
        slug=agent.slug,
    )


def load_live_graph(db: Session, root: Agent) -> AgentGraph:
    nodes: dict[str, NodeConfig] = {str(root.id): node_from_agent(root)}
    queue = [root]
    visited = {root.id}
    while queue:
        parent = queue.pop(0)
        links = (
            db.query(AgentSubAgent)
            .filter(AgentSubAgent.parent_id == parent.id)
            .order_by(AgentSubAgent.position.asc(), AgentSubAgent.id.asc())
            .all()
        )
        for link in links:
            if link.child_id in visited:
                continue
            child = db.get(Agent, link.child_id)
            if not child:
                continue
            visited.add(link.child_id)
            nodes[str(child.id)] = node_from_agent(child)
            queue.append(child)
    # Remove child references pointing at agents that no longer exist.
    for node in nodes.values():
        node.children = [c for c in node.children if c in nodes]
    return AgentGraph(root_id=str(root.id), nodes=nodes)


def graph_from_snapshot(snapshot: dict[str, Any]) -> AgentGraph:
    raw_nodes = snapshot.get("agents") or {}
    nodes: dict[str, NodeConfig] = {}
    for key, raw in raw_nodes.items():
        nid = str(raw.get("id", key))
        nodes[nid] = NodeConfig(
            id=nid,
            name=raw.get("name") or "未命名智能体",
            emoji=raw.get("emoji") or "🤖",
            description=raw.get("description") or "",
            category=raw.get("category") or "通用助手",
            tags=list(raw.get("tags") or []),
            system_prompt=raw.get("system_prompt") or "",
            welcome_message=raw.get("welcome_message") or "",
            suggested_prompts=list(raw.get("suggested_prompts") or []),
            provider_id=raw.get("provider_id"),
            model=raw.get("model") or "",
            use_demo=bool(raw.get("use_demo", True)),
            temperature=float(raw.get("temperature") if raw.get("temperature") is not None else 0.5),
            strategy=raw.get("strategy") or "supervisor",
            children=[str(c) for c in (raw.get("children") or [])],
            knowledge_ids=[int(k) for k in (raw.get("knowledge_ids") or [])],
            mcp_servers=[
                {"server_id": int(m["server_id"]), "tools": m.get("tools")}
                for m in (raw.get("mcp_servers") or [])
                if isinstance(m, dict) and m.get("server_id") is not None
            ],
            owner_id=raw.get("owner_id"),
            slug=raw.get("slug"),
        )
    for node in nodes.values():
        node.children = [c for c in node.children if c in nodes]
    root_id = str(snapshot.get("root_id") or (next(iter(nodes)) if nodes else ""))
    return AgentGraph(root_id=root_id, nodes=nodes)


def build_snapshot(db: Session, root: Agent) -> dict[str, Any]:
    """Capture a self-contained, versioned snapshot of an agent team."""
    graph = load_live_graph(db, root)
    kb_names: dict[str, str] = {}
    mcp_names: dict[str, str] = {}
    for node in graph.nodes.values():
        for kb_id in node.knowledge_ids:
            key = str(kb_id)
            if key not in kb_names:
                kb = db.get(KnowledgeBase, kb_id)
                kb_names[key] = kb.name if kb else "（知识库已删除）"
        for item in node.mcp_servers:
            key = str(item["server_id"])
            if key not in mcp_names:
                server = db.get(McpServer, item["server_id"])
                mcp_names[key] = server.name if server else "（MCP 服务已删除）"
    agents: dict[str, Any] = {}
    for nid, node in graph.nodes.items():
        agents[nid] = {
            "id": int(nid),
            "name": node.name,
            "emoji": node.emoji,
            "description": node.description,
            "category": node.category,
            "tags": node.tags,
            "system_prompt": node.system_prompt,
            "welcome_message": node.welcome_message,
            "suggested_prompts": node.suggested_prompts,
            "provider_id": node.provider_id,
            "model": node.model,
            "use_demo": node.use_demo,
            "temperature": node.temperature,
            "strategy": node.strategy,
            "children": node.children,
            "knowledge_ids": node.knowledge_ids,
            "mcp_servers": node.mcp_servers,
            "owner_id": node.owner_id,
            "slug": node.slug,
        }
    return {
        "version": 1,
        "root_id": graph.root_id,
        "agents": agents,
        "meta": {
            "kb_names": kb_names,
            "mcp_names": mcp_names,
            "agent_count": len(agents),
        },
        "generated_at": _now_iso(),
    }


def _now_iso() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat(timespec="seconds")
