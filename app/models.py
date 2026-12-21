"""SQLAlchemy ORM models."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from .database import Base


def utcnow() -> datetime:
    """Naive UTC timestamp (SQLite friendly)."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt.isoformat(timespec="seconds") + "Z"


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    username = Column(String(40), unique=True, nullable=False, index=True)
    email = Column(String(120), unique=True, nullable=True)
    password_hash = Column(String(200), nullable=False)
    display_name = Column(String(60), nullable=False)
    avatar = Column(String(16), default="🙂")
    bio = Column(String(300), default="")
    created_at = Column(DateTime, default=utcnow, nullable=False)


class Provider(Base):
    __tablename__ = "providers"

    id = Column(Integer, primary_key=True)
    owner_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(80), nullable=False)
    base_url = Column(String(300), nullable=False)
    api_key_enc = Column(Text, nullable=True)
    models_json = Column(JSON, default=list)
    default_model = Column(String(120), default="")
    note = Column(String(300), default="")
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)


class KnowledgeBase(Base):
    __tablename__ = "knowledge_bases"

    id = Column(Integer, primary_key=True)
    owner_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    description = Column(String(500), default="")
    emoji = Column(String(16), default="📚")
    kind = Column(String(20), default="internal")  # internal | external
    provider = Column(String(20), default="internal")  # internal | ragflow | dify
    endpoint = Column(String(400), default="")
    dataset_id = Column(String(200), default="")
    api_key_enc = Column(Text, nullable=True)
    cloned_root_id = Column(Integer, nullable=True, index=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    documents = relationship("Document", back_populates="knowledge_base", cascade="all, delete-orphan")


class Document(Base):
    __tablename__ = "documents"

    id = Column(Integer, primary_key=True)
    kb_id = Column(Integer, ForeignKey("knowledge_bases.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    source_type = Column(String(20), default="text")  # file | text | url
    mime = Column(String(100), default="text/plain")
    size = Column(Integer, default=0)
    content = Column(Text, default="")
    chunk_count = Column(Integer, default=0)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    knowledge_base = relationship("KnowledgeBase", back_populates="documents")
    chunks = relationship("Chunk", back_populates="document", cascade="all, delete-orphan")


class Chunk(Base):
    __tablename__ = "chunks"

    id = Column(Integer, primary_key=True)
    kb_id = Column(Integer, ForeignKey("knowledge_bases.id", ondelete="CASCADE"), nullable=False, index=True)
    document_id = Column(Integer, ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True)
    idx = Column(Integer, default=0)
    content = Column(Text, nullable=False)
    char_len = Column(Integer, default=0)

    document = relationship("Document", back_populates="chunks")


class McpServer(Base):
    __tablename__ = "mcp_servers"

    id = Column(Integer, primary_key=True)
    owner_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    name = Column(String(100), nullable=False)
    description = Column(String(500), default="")
    transport = Column(String(30), default="stdio")  # stdio | streamable_http | sse
    command = Column(String(300), default="")
    args_json = Column(JSON, default=list)
    env_enc = Column(Text, nullable=True)
    url = Column(String(500), default="")
    headers_enc = Column(Text, nullable=True)
    enabled = Column(Boolean, default=True)
    is_builtin = Column(Boolean, default=False)
    last_status = Column(String(20), default="unknown")  # unknown | ok | error | needs_setup
    last_error = Column(String(500), default="")
    tools_cache_json = Column(JSON, default=list)
    last_connected_at = Column(DateTime, nullable=True)
    cloned_root_id = Column(Integer, nullable=True, index=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)


class Agent(Base):
    __tablename__ = "agents"

    id = Column(Integer, primary_key=True)
    owner_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    emoji = Column(String(16), default="🤖")
    description = Column(String(600), default="")
    category = Column(String(40), default="通用助手")
    tags_json = Column(JSON, default=list)
    system_prompt = Column(Text, default="")
    welcome_message = Column(Text, default="")
    suggested_prompts_json = Column(JSON, default=list)
    provider_id = Column(Integer, ForeignKey("providers.id", ondelete="SET NULL"), nullable=True)
    model = Column(String(120), default="")
    use_demo = Column(Boolean, default=True)
    temperature = Column(Float, default=0.5)
    strategy = Column(String(20), default="supervisor")  # supervisor | pipeline
    status = Column(String(20), default="draft")  # draft | published
    visibility = Column(String(20), default="public")  # public | unlisted
    slug = Column(String(80), unique=True, nullable=True, index=True)
    published_snapshot_json = Column(JSON, nullable=True)
    published_at = Column(DateTime, nullable=True)
    forked_from_id = Column(Integer, nullable=True)
    cloned_root_id = Column(Integer, nullable=True, index=True)
    fork_count = Column(Integer, default=0)
    views = Column(Integer, default=0)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    owner = relationship("User")
    knowledge_links = relationship(
        "AgentKnowledge", back_populates="agent", cascade="all, delete-orphan", lazy="selectin"
    )
    mcp_links = relationship("AgentMCP", back_populates="agent", cascade="all, delete-orphan", lazy="selectin")
    child_links = relationship(
        "AgentSubAgent",
        foreign_keys="AgentSubAgent.parent_id",
        back_populates="parent",
        cascade="all, delete-orphan",
        order_by="AgentSubAgent.position",
        lazy="selectin",
    )


class AgentKnowledge(Base):
    __tablename__ = "agent_knowledge"

    agent_id = Column(Integer, ForeignKey("agents.id", ondelete="CASCADE"), primary_key=True)
    kb_id = Column(Integer, ForeignKey("knowledge_bases.id", ondelete="CASCADE"), primary_key=True)
    agent = relationship("Agent", back_populates="knowledge_links")


class AgentMCP(Base):
    __tablename__ = "agent_mcp"

    agent_id = Column(Integer, ForeignKey("agents.id", ondelete="CASCADE"), primary_key=True)
    server_id = Column(Integer, ForeignKey("mcp_servers.id", ondelete="CASCADE"), primary_key=True)
    tools_json = Column(JSON, nullable=True)  # null = all tools
    agent = relationship("Agent", back_populates="mcp_links")


class AgentSubAgent(Base):
    __tablename__ = "agent_subagents"
    __table_args__ = (UniqueConstraint("parent_id", "child_id", name="uq_parent_child"),)

    id = Column(Integer, primary_key=True)
    parent_id = Column(Integer, ForeignKey("agents.id", ondelete="CASCADE"), nullable=False, index=True)
    child_id = Column(Integer, ForeignKey("agents.id", ondelete="CASCADE"), nullable=False, index=True)
    position = Column(Integer, default=0)
    parent = relationship("Agent", foreign_keys=[parent_id], back_populates="child_links")


class Conversation(Base):
    __tablename__ = "conversations"

    id = Column(Integer, primary_key=True)
    agent_id = Column(Integer, ForeignKey("agents.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    mode = Column(String(20), default="private")  # private | public
    visitor_key = Column(String(64), nullable=True, index=True)
    title = Column(String(200), default="新对话")
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    messages = relationship("Message", back_populates="conversation", cascade="all, delete-orphan", order_by="Message.id")


class Message(Base):
    __tablename__ = "messages"

    id = Column(Integer, primary_key=True)
    conversation_id = Column(Integer, ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String(20), nullable=False)  # user | assistant
    content = Column(Text, default="")
    trace_json = Column(JSON, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    conversation = relationship("Conversation", back_populates="messages")


class AgentLike(Base):
    __tablename__ = "agent_likes"
    __table_args__ = (UniqueConstraint("user_id", "agent_id", name="uq_user_like"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    agent_id = Column(Integer, ForeignKey("agents.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)


class AgentFavorite(Base):
    __tablename__ = "agent_favorites"
    __table_args__ = (UniqueConstraint("user_id", "agent_id", name="uq_user_favorite"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    agent_id = Column(Integer, ForeignKey("agents.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)


class Comment(Base):
    __tablename__ = "comments"

    id = Column(Integer, primary_key=True)
    agent_id = Column(Integer, ForeignKey("agents.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    content = Column(Text, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    user = relationship("User")
