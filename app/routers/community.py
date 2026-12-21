"""Community plaza routes: discovery, likes, favorites, forks and comments."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    Agent,
    AgentFavorite,
    AgentLike,
    Comment,
    User,
    iso,
    utcnow,
)
from ..services.bundles import fork_published
from ..services.serializers import (
    CATEGORIES,
    community_card,
    public_agent_detail,
    serialize_agent,
    user_public,
)
from .deps import get_current_user, get_optional_user

router = APIRouter(prefix="/api/community", tags=["community"])


class CommentIn(BaseModel):
    content: str = Field(min_length=1, max_length=1000)


def _published_agent(db: Session, slug: str) -> Agent:
    agent = db.query(Agent).filter(Agent.slug == slug, Agent.status == "published").first()
    if not agent:
        raise HTTPException(status_code=404, detail="该智能体尚未发布或已下线")
    return agent


def _public_agent(db: Session, slug: str) -> Agent:
    agent = _published_agent(db, slug)
    if (agent.visibility or "public") != "public":
        raise HTTPException(status_code=404, detail="该智能体未在社区公开")
    return agent


@router.get("/agents")
def community_agents(
    q: str | None = None,
    category: str | None = None,
    sort: str = "hot",
    limit: int = 60,
    viewer: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    agents = (
        db.query(Agent)
        .filter(Agent.status == "published", Agent.visibility == "public")
        .all()
    )
    needle = (q or "").strip().lower()
    cards = []
    for agent in agents:
        if category and category not in ("全部", "all") and agent.category != category:
            continue
        card = community_card(db, agent)
        if needle:
            haystack = " ".join(
                [
                    card["name"] or "",
                    card["description"] or "",
                    " ".join(card["tags"]),
                    card["category"] or "",
                    (card["owner"] or {}).get("display_name", ""),
                ]
            ).lower()
            if needle not in haystack:
                continue
        cards.append(card)

    if sort == "new":
        cards.sort(key=lambda c: c.get("published_at") or "", reverse=True)
    elif sort == "forks":
        cards.sort(key=lambda c: (c["fork_count"], c["likes_count"]), reverse=True)
    else:
        cards.sort(key=lambda c: c["hot_score"], reverse=True)

    # Creator leaderboard computed from public published agents.
    creators: dict[int, dict] = {}
    for card in cards:
        owner = card.get("owner")
        if not owner:
            continue
        entry = creators.setdefault(
            owner["id"],
            {"user": owner, "agent_count": 0, "likes": 0, "forks": 0, "score": 0},
        )
        entry["agent_count"] += 1
        entry["likes"] += card["likes_count"]
        entry["forks"] += card["fork_count"]
        entry["score"] += card["likes_count"] * 2 + card["fork_count"] * 3 + card["views"] * 0.01
    leaderboard = sorted(creators.values(), key=lambda c: c["score"], reverse=True)[:6]

    total = len(cards)
    cards = cards[: max(1, min(limit, 100))]
    return {
        "items": cards,
        "total": total,
        "categories": CATEGORIES,
        "creators": leaderboard,
    }


@router.get("/agents/{slug}")
def community_agent_detail(slug: str, viewer: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    agent = _public_agent(db, slug)
    return public_agent_detail(db, agent, viewer)


@router.post("/agents/{slug}/like")
def toggle_like(slug: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = _public_agent(db, slug)
    existing = (
        db.query(AgentLike)
        .filter(AgentLike.user_id == user.id, AgentLike.agent_id == agent.id)
        .first()
    )
    if existing:
        db.delete(existing)
        liked = False
    else:
        db.add(AgentLike(user_id=user.id, agent_id=agent.id))
        liked = True
    db.commit()
    count = db.query(func.count(AgentLike.id)).filter(AgentLike.agent_id == agent.id).scalar() or 0
    return {"liked": liked, "likes_count": int(count)}


@router.post("/agents/{slug}/favorite")
def toggle_favorite(slug: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = _public_agent(db, slug)
    existing = (
        db.query(AgentFavorite)
        .filter(AgentFavorite.user_id == user.id, AgentFavorite.agent_id == agent.id)
        .first()
    )
    if existing:
        db.delete(existing)
        favorited = False
    else:
        db.add(AgentFavorite(user_id=user.id, agent_id=agent.id))
        favorited = True
    db.commit()
    count = db.query(func.count(AgentFavorite.id)).filter(AgentFavorite.agent_id == agent.id).scalar() or 0
    return {"favorited": favorited, "favorites_count": int(count)}


@router.post("/agents/{slug}/fork")
def fork_agent(slug: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = _public_agent(db, slug)
    try:
        new_agent = fork_published(db, user.id, agent)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.commit()
    db.expire_all()
    fresh = db.get(Agent, new_agent.id)
    return {
        "agent": serialize_agent(db, fresh, owner=db.get(User, user.id)),
        "fork_count": int(db.get(Agent, agent.id).fork_count or 0),
    }


def _comment_public(db: Session, comment: Comment, viewer: User | None, agent_owner_id: int) -> dict:
    author = db.get(User, comment.user_id)
    return {
        "id": comment.id,
        "content": comment.content,
        "user": user_public(author) if author else None,
        "created_at": iso(comment.created_at),
        "can_delete": bool(viewer and (viewer.id == comment.user_id or viewer.id == agent_owner_id)),
    }


@router.get("/agents/{slug}/comments")
def list_comments(slug: str, viewer: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    agent = _public_agent(db, slug)
    comments = (
        db.query(Comment)
        .filter(Comment.agent_id == agent.id)
        .order_by(Comment.created_at.desc(), Comment.id.desc())
        .limit(100)
        .all()
    )
    return {"items": [_comment_public(db, c, viewer, agent.owner_id) for c in comments], "total": len(comments)}


@router.post("/agents/{slug}/comments")
def create_comment(slug: str, payload: CommentIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = _public_agent(db, slug)
    content = payload.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="评论内容不能为空")
    comment = Comment(agent_id=agent.id, user_id=user.id, content=content, created_at=utcnow())
    db.add(comment)
    db.commit()
    db.refresh(comment)
    count = db.query(func.count(Comment.id)).filter(Comment.agent_id == agent.id).scalar() or 0
    return {"comment": _comment_public(db, comment, user, agent.owner_id), "total": int(count)}


@router.delete("/comments/{comment_id}")
def delete_comment(comment_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    comment = db.get(Comment, comment_id)
    if not comment:
        raise HTTPException(status_code=404, detail="评论不存在")
    agent = db.get(Agent, comment.agent_id)
    if comment.user_id != user.id and (not agent or agent.owner_id != user.id):
        raise HTTPException(status_code=403, detail="只能删除自己的评论或自己智能体下的评论")
    agent_id = comment.agent_id
    db.delete(comment)
    db.commit()
    count = db.query(func.count(Comment.id)).filter(Comment.agent_id == agent_id).scalar() or 0
    return {"ok": True, "total": int(count)}
