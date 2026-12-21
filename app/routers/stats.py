"""Workbench overview statistics."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    Agent,
    Conversation,
    KnowledgeBase,
    McpServer,
    Provider,
    User,
    iso,
)
from ..services.serializers import community_card, serialize_agent
from .deps import get_current_user

router = APIRouter(prefix="/api/stats", tags=["stats"])


@router.get("/overview")
def overview(user=Depends(get_current_user), db: Session = Depends(get_db)):
    my_agents = (
        db.query(Agent)
        .filter(Agent.owner_id == user.id)
        .order_by(Agent.updated_at.desc(), Agent.id.desc())
        .all()
    )
    recent_agents = [serialize_agent(db, a, owner=user) for a in my_agents[:4]]
    published_count = len([a for a in my_agents if a.status == "published"])
    conv_count = (
        db.query(func.count(Conversation.id))
        .filter(Conversation.user_id == user.id, Conversation.mode == "private")
        .scalar()
        or 0
    )
    kb_count = db.query(func.count(KnowledgeBase.id)).filter(KnowledgeBase.owner_id == user.id).scalar() or 0
    mcp_count = (
        db.query(func.count(McpServer.id))
        .filter((McpServer.owner_id == user.id) | (McpServer.is_builtin.is_(True)))
        .scalar()
        or 0
    )
    provider_count = db.query(func.count(Provider.id)).filter(Provider.owner_id == user.id).scalar() or 0

    recent_convs = (
        db.query(Conversation)
        .filter(Conversation.user_id == user.id, Conversation.mode == "private")
        .order_by(Conversation.updated_at.desc(), Conversation.id.desc())
        .limit(5)
        .all()
    )
    recent_conversations = []
    for conv in recent_convs:
        agent = db.get(Agent, conv.agent_id)
        if not agent:
            continue
        recent_conversations.append(
            {
                "id": conv.id,
                "title": conv.title,
                "agent_id": agent.id,
                "agent_name": agent.name,
                "agent_emoji": agent.emoji,
                "updated_at": iso(conv.updated_at),
            }
        )

    public_agents = (
        db.query(Agent)
        .filter(Agent.status == "published", Agent.visibility == "public")
        .all()
    )
    cards = [community_card(db, a) for a in public_agents]
    cards.sort(key=lambda c: c["hot_score"], reverse=True)

    return {
        "my_agents_count": len(my_agents),
        "published_count": published_count,
        "conversations_count": int(conv_count),
        "kb_count": int(kb_count),
        "mcp_count": int(mcp_count),
        "provider_count": int(provider_count),
        "recent_agents": recent_agents,
        "trending_agents": cards[:4],
        "recent_conversations": recent_conversations,
        "community": {"published_agents": len(cards)},
    }
