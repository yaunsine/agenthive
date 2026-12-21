"""Conversation history and SSE streaming chat routes (private + public)."""
from __future__ import annotations

import asyncio
import json
import logging
import secrets
import time
from contextlib import suppress
from typing import Any, AsyncGenerator

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..database import SessionLocal, get_db
from ..models import Agent, Conversation, Message, User, iso, utcnow
from ..services.graph import graph_from_snapshot, load_live_graph
from ..services.llm import resolve_engine
from ..services.runtime import RunContext, execute_agent
from .deps import get_current_user, get_optional_user

logger = logging.getLogger("agenthive.chat")

router = APIRouter(prefix="/api", tags=["chat"])
public_router = APIRouter(prefix="/api/public", tags=["public"])

TRACE_TYPES = {"tool_call", "tool_result", "delegate_start", "delegate_end", "notice", "error"}
SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
    "Connection": "keep-alive",
}


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=8000)
    conversation_id: int | None = None


class PublicChatIn(ChatIn):
    visitor_id: str | None = Field(default=None, max_length=64)


def sse(event: dict[str, Any]) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False, default=str)}\n\n"


def _title_from(text: str) -> str:
    clean = " ".join((text or "").split())
    if not clean:
        return "新对话"
    return clean[:26] + ("…" if len(clean) > 26 else "")


def _filtered_trace(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [e for e in events if e.get("type") in TRACE_TYPES]


def _streaming_response(generator: AsyncGenerator[str, None]) -> StreamingResponse:
    return StreamingResponse(generator, media_type="text/event-stream; charset=utf-8", headers=SSE_HEADERS)


def _engine_name(db: Session, graph) -> str:
    root = graph.node(graph.root_id)
    if not root:
        return "demo"
    return "demo" if resolve_engine(db, root) is None else "llm"


# ---------------------------------------------------------------------------
# Private (workbench) conversations
# ---------------------------------------------------------------------------
@router.get("/agents/{agent_id}/conversations")
def list_conversations(agent_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    agent = db.get(Agent, agent_id)
    if not agent or agent.owner_id != user.id:
        raise HTTPException(status_code=404, detail="智能体不存在")
    convs = (
        db.query(Conversation)
        .filter(
            Conversation.agent_id == agent.id,
            Conversation.user_id == user.id,
            Conversation.mode == "private",
        )
        .order_by(Conversation.updated_at.desc(), Conversation.id.desc())
        .limit(80)
        .all()
    )
    items = []
    for conv in convs:
        count = db.query(Message).filter(Message.conversation_id == conv.id).count()
        last = (
            db.query(Message)
            .filter(Message.conversation_id == conv.id)
            .order_by(Message.id.desc())
            .first()
        )
        items.append(
            {
                "id": conv.id,
                "title": conv.title,
                "message_count": count,
                "last_message": (last.content[:80] if last else ""),
                "created_at": iso(conv.created_at),
                "updated_at": iso(conv.updated_at),
            }
        )
    return {"items": items}


@router.get("/conversations/{conversation_id}")
def get_conversation(conversation_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    conv = db.get(Conversation, conversation_id)
    if not conv or conv.user_id != user.id or conv.mode != "private":
        raise HTTPException(status_code=404, detail="对话不存在")
    messages = (
        db.query(Message)
        .filter(Message.conversation_id == conv.id)
        .order_by(Message.id.asc())
        .all()
    )
    return {
        "id": conv.id,
        "agent_id": conv.agent_id,
        "title": conv.title,
        "created_at": iso(conv.created_at),
        "updated_at": iso(conv.updated_at),
        "messages": [
            {
                "id": m.id,
                "role": m.role,
                "content": m.content or "",
                "trace": m.trace_json,
                "created_at": iso(m.created_at),
            }
            for m in messages
        ],
    }


@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    conv = db.get(Conversation, conversation_id)
    if not conv or conv.user_id != user.id or conv.mode != "private":
        raise HTTPException(status_code=404, detail="对话不存在")
    db.delete(conv)
    db.commit()
    return {"ok": True}


@router.post("/agents/{agent_id}/chat/stream")
async def chat_stream(
    agent_id: int,
    payload: ChatIn,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    agent = db.get(Agent, agent_id)
    if not agent or agent.owner_id != user.id:
        raise HTTPException(status_code=404, detail="智能体不存在")
    message = payload.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="消息不能为空")
    return _streaming_response(
        _private_stream(agent_id, user.id, message, payload.conversation_id)
    )


async def _private_stream(
    agent_id: int, user_id: int, message: str, conversation_id: int | None
) -> AsyncGenerator[str, None]:
    db = SessionLocal()
    task: asyncio.Task | None = None
    try:
        agent = db.get(Agent, agent_id)
        if not agent or agent.owner_id != user_id:
            yield sse({"type": "error", "message": "智能体不存在或无权访问"})
            return
        conv = db.get(Conversation, conversation_id) if conversation_id else None
        if not conv or conv.agent_id != agent.id or conv.user_id != user_id or conv.mode != "private":
            conv = Conversation(agent_id=agent.id, user_id=user_id, mode="private", title="新对话")
            db.add(conv)
            db.flush()
        history_rows = (
            db.query(Message)
            .filter(Message.conversation_id == conv.id)
            .order_by(Message.id.desc())
            .limit(12)
            .all()
        )
        history = [
            {"role": m.role, "content": m.content}
            for m in reversed(history_rows)
            if m.role in ("user", "assistant") and m.content
        ]
        db.add(Message(conversation_id=conv.id, role="user", content=message))
        if not history_rows:
            conv.title = _title_from(message)
        conv.updated_at = utcnow()
        db.commit()

        graph = load_live_graph(db, agent)
        engine_name = _engine_name(db, graph)
        root = graph.node(graph.root_id)
        if not root:
            yield sse({"type": "error", "message": "智能体图配置无效"})
            return

        queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        events: list[dict[str, Any]] = []

        async def emit(ev: dict[str, Any]) -> None:
            events.append(ev)
            await queue.put(ev)

        started = time.perf_counter()
        yield sse(
            {
                "type": "meta",
                "mode": "private",
                "conversation_id": conv.id,
                "conversation_title": conv.title,
                "engine": engine_name,
                "agent": {"id": root.id, "name": root.name, "emoji": root.emoji},
            }
        )

        async def runner() -> None:
            try:
                result = await execute_agent(
                    graph, graph.root_id, message, RunContext(db, emit), stream=True, depth=0, history=history
                )
                await queue.put({"type": "__result__", "result": result})
            except Exception:  # noqa: BLE001
                logger.exception("Chat runner failed")
                await queue.put({"type": "__exception__", "message": "运行异常，请稍后重试"})
            finally:
                await queue.put(None)

        task = asyncio.create_task(runner())
        while True:
            item = await queue.get()
            if item is None:
                break
            kind = item.get("type")
            if kind == "__result__":
                result = item["result"]
                duration_ms = int((time.perf_counter() - started) * 1000)
                trace = {
                    "events": _filtered_trace(events),
                    "usage": result.usage,
                    "duration_ms": duration_ms,
                    "engine": result.engine,
                }
                assistant = Message(
                    conversation_id=conv.id,
                    role="assistant",
                    content=result.answer,
                    trace_json=trace,
                )
                db.add(assistant)
                conv.updated_at = utcnow()
                db.commit()
                db.refresh(assistant)
                yield sse(
                    {
                        "type": "done",
                        "mode": "private",
                        "conversation_id": conv.id,
                        "conversation_title": conv.title,
                        "message_id": assistant.id,
                        "content": result.answer,
                        "trace": trace,
                        "engine": result.engine,
                        "error": result.error,
                    }
                )
            elif kind == "__exception__":
                yield sse({"type": "error", "message": item.get("message") or "运行异常"})
            else:
                yield sse(item)
    except asyncio.CancelledError:
        raise
    except Exception:  # noqa: BLE001
        logger.exception("Private stream failed")
        yield sse({"type": "error", "message": "服务暂时不可用，请稍后重试"})
    finally:
        if task is not None and not task.done():
            task.cancel()
            with suppress(BaseException):
                await task
        db.close()


# ---------------------------------------------------------------------------
# Public share chat (no login required)
# ---------------------------------------------------------------------------
@public_router.post("/agents/{slug}/chat/stream")
async def public_chat_stream(
    slug: str,
    payload: PublicChatIn,
    db: Session = Depends(get_db),
):
    agent = (
        db.query(Agent)
        .filter(Agent.slug == slug, Agent.status == "published")
        .first()
    )
    if not agent or not isinstance(agent.published_snapshot_json, dict):
        raise HTTPException(status_code=404, detail="分享的智能体不存在或已下线")
    message = payload.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="消息不能为空")
    visitor_id = (payload.visitor_id or "").strip()[:64] or None
    return _streaming_response(
        _public_stream(slug, message, payload.conversation_id, visitor_id)
    )


async def _public_stream(
    slug: str, message: str, conversation_id: int | None, visitor_id: str | None
) -> AsyncGenerator[str, None]:
    db = SessionLocal()
    task: asyncio.Task | None = None
    try:
        agent = (
            db.query(Agent)
            .filter(Agent.slug == slug, Agent.status == "published")
            .first()
        )
        if not agent or not isinstance(agent.published_snapshot_json, dict):
            yield sse({"type": "error", "message": "分享的智能体不存在或已下线"})
            return
        visitor_key = visitor_id or secrets.token_hex(16)
        conv = db.get(Conversation, conversation_id) if conversation_id else None
        if (
            not conv
            or conv.agent_id != agent.id
            or conv.mode != "public"
            or conv.visitor_key != visitor_key
        ):
            conv = Conversation(
                agent_id=agent.id,
                user_id=None,
                mode="public",
                visitor_key=visitor_key,
                title="新对话",
            )
            db.add(conv)
            db.flush()
        history_rows = (
            db.query(Message)
            .filter(Message.conversation_id == conv.id)
            .order_by(Message.id.desc())
            .limit(12)
            .all()
        )
        history = [
            {"role": m.role, "content": m.content}
            for m in reversed(history_rows)
            if m.role in ("user", "assistant") and m.content
        ]
        db.add(Message(conversation_id=conv.id, role="user", content=message))
        if not history_rows:
            conv.title = _title_from(message)
        conv.updated_at = utcnow()
        db.commit()

        graph = graph_from_snapshot(agent.published_snapshot_json)
        engine_name = _engine_name(db, graph)
        root = graph.node(graph.root_id)
        if not root:
            yield sse({"type": "error", "message": "分享的智能体配置无效"})
            return

        queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        events: list[dict[str, Any]] = []

        async def emit(ev: dict[str, Any]) -> None:
            events.append(ev)
            await queue.put(ev)

        started = time.perf_counter()
        yield sse(
            {
                "type": "meta",
                "mode": "public",
                "conversation_id": conv.id,
                "conversation_title": conv.title,
                "visitor_id": visitor_key,
                "engine": engine_name,
                "agent": {"id": root.id, "name": root.name, "emoji": root.emoji},
            }
        )

        async def runner() -> None:
            try:
                result = await execute_agent(
                    graph, graph.root_id, message, RunContext(db, emit), stream=True, depth=0, history=history
                )
                await queue.put({"type": "__result__", "result": result})
            except Exception:  # noqa: BLE001
                logger.exception("Public chat runner failed")
                await queue.put({"type": "__exception__", "message": "运行异常，请稍后重试"})
            finally:
                await queue.put(None)

        task = asyncio.create_task(runner())
        while True:
            item = await queue.get()
            if item is None:
                break
            kind = item.get("type")
            if kind == "__result__":
                result = item["result"]
                duration_ms = int((time.perf_counter() - started) * 1000)
                trace = {
                    "events": _filtered_trace(events),
                    "usage": result.usage,
                    "duration_ms": duration_ms,
                    "engine": result.engine,
                }
                assistant = Message(
                    conversation_id=conv.id,
                    role="assistant",
                    content=result.answer,
                    trace_json=trace,
                )
                db.add(assistant)
                conv.updated_at = utcnow()
                db.commit()
                db.refresh(assistant)
                yield sse(
                    {
                        "type": "done",
                        "mode": "public",
                        "conversation_id": conv.id,
                        "conversation_title": conv.title,
                        "visitor_id": visitor_key,
                        "message_id": assistant.id,
                        "content": result.answer,
                        "trace": trace,
                        "engine": result.engine,
                        "error": result.error,
                    }
                )
            elif kind == "__exception__":
                yield sse({"type": "error", "message": item.get("message") or "运行异常"})
            else:
                yield sse(item)
    except asyncio.CancelledError:
        raise
    except Exception:  # noqa: BLE001
        logger.exception("Public stream failed")
        yield sse({"type": "error", "message": "服务暂时不可用，请稍后重试"})
    finally:
        if task is not None and not task.done():
            task.cancel()
            with suppress(BaseException):
                await task
        db.close()
