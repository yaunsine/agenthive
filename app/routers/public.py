"""Public share page routes (agent detail + view counter)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Agent, User
from ..services.serializers import public_agent_detail
from .deps import get_optional_user

router = APIRouter(prefix="/api/public", tags=["public"])


def _published(db: Session, slug: str) -> Agent:
    agent = (
        db.query(Agent)
        .filter(Agent.slug == slug, Agent.status == "published")
        .first()
    )
    if not agent or not isinstance(agent.published_snapshot_json, dict):
        raise HTTPException(status_code=404, detail="分享的智能体不存在或已下线")
    return agent


@router.get("/agents/{slug}")
def public_agent(slug: str, viewer: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    agent = _published(db, slug)
    return public_agent_detail(db, agent, viewer)


@router.post("/agents/{slug}/view")
def count_view(slug: str, db: Session = Depends(get_db)):
    agent = _published(db, slug)
    agent.views = int(agent.views or 0) + 1
    db.commit()
    return {"views": agent.views}
