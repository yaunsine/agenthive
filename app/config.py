"""Application configuration for AgentHive."""
from __future__ import annotations

import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

# Load an optional local .env file (real environment variables take precedence).
try:
    from dotenv import load_dotenv

    load_dotenv(BASE_DIR / ".env", override=False)
except Exception:  # pragma: no cover - dotenv is optional at runtime
    pass


def _data_dir() -> Path:
    raw = os.getenv("AGENTHIVE_DATA_DIR") or str(BASE_DIR / "data")
    path = Path(raw).expanduser().resolve()
    path.mkdir(parents=True, exist_ok=True)
    return path


DATA_DIR = _data_dir()
DB_PATH = DATA_DIR / "agenthive.db"
DATABASE_URL = os.getenv("AGENTHIVE_DATABASE_URL") or f"sqlite:///{DB_PATH.as_posix()}"


def _secret_key() -> str:
    env = os.getenv("AGENTHIVE_SECRET")
    if env:
        return env
    secret_file = DATA_DIR / ".secret"
    if not secret_file.exists():
        secret_file.write_text(secrets.token_urlsafe(48), encoding="utf-8")
        try:
            os.chmod(secret_file, 0o600)
        except OSError:
            pass
    return secret_file.read_text(encoding="utf-8").strip()


SECRET_KEY = _secret_key()
TOKEN_EXPIRE_DAYS = int(os.getenv("AGENTHIVE_TOKEN_DAYS", "7"))
ALLOW_REGISTRATION = os.getenv("AGENTHIVE_ALLOW_REGISTRATION", "1") != "0"
DEMO_DELAY = float(os.getenv("AGENTHIVE_DEMO_DELAY", "0.008"))
MAX_UPLOAD_BYTES = int(os.getenv("AGENTHIVE_MAX_UPLOAD_MB", "15")) * 1024 * 1024
APP_NAME = "AgentHive"
APP_VERSION = "1.0.0"

OPENAPI_TAGS = [
    {"name": "auth", "description": "注册、登录与个人资料"},
    {"name": "agents", "description": "智能体设计与团队编排"},
    {"name": "knowledge", "description": "知识库与文档检索"},
    {"name": "mcp", "description": "MCP 服务接入与工具发现"},
    {"name": "providers", "description": "模型服务商配置"},
    {"name": "chat", "description": "智能体对话与流式运行"},
    {"name": "community", "description": "社区广场、点赞、收藏与评论"},
    {"name": "public", "description": "公开分享页与免登录体验"},
    {"name": "stats", "description": "工作台概览"},
]
