"""AgentHive · 蜂巢智体 — application entrypoint."""
from __future__ import annotations

import logging
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import APP_NAME, APP_VERSION, BASE_DIR, OPENAPI_TAGS
from .database import Base, SessionLocal, engine, ensure_sqlite_columns
from .routers import agents, auth, chat, community, knowledge, mcp, providers, public, stats
from .seed import seed_database

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("agenthive")

STATIC_DIR = Path(__file__).resolve().parent / "static"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    ensure_sqlite_columns()
    db = SessionLocal()
    try:
        seed_database(db)
    except Exception:
        db.rollback()
        logger.exception("Database seeding failed")
        raise
    finally:
        db.close()
    logger.info("%s %s ready — open http://127.0.0.1:8000", APP_NAME, APP_VERSION)
    yield


app = FastAPI(
    title="AgentHive · 蜂巢智体 API",
    description=(
        "面向中文用户的开源多智能体设计工坊：可视化设计智能体、连接知识库与 MCP 工具、"
        "编排主管与子智能体、一键发布到社区并分享给所有人体验。"
    ),
    version=APP_VERSION,
    openapi_tags=OPENAPI_TAGS,
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url=None,
)


@app.middleware("http")
async def add_basic_headers(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    response.headers["X-Response-Time-ms"] = f"{(time.perf_counter() - started) * 1000:.1f}"
    return response


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    first = exc.errors()[0] if exc.errors() else {}
    loc = ".".join(str(p) for p in (first.get("loc") or []) if p != "body")
    message = first.get("msg") or "请求参数不合法"
    return JSONResponse(status_code=422, content={"detail": f"参数校验失败（{loc}）：{message}"})


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception):
    logger.exception("Unhandled error: %s", exc)
    return JSONResponse(status_code=500, content={"detail": "服务器内部错误，请稍后重试"})


@app.get("/api/health", tags=["stats"])
@app.get("/health", include_in_schema=False)
def health():
    return {"status": "ok", "name": APP_NAME, "version": APP_VERSION, "docs": "/docs"}


app.include_router(auth.router)
app.include_router(agents.router)
app.include_router(knowledge.router)
app.include_router(mcp.router)
app.include_router(providers.router)
app.include_router(chat.router)
app.include_router(chat.public_router)
app.include_router(community.router)
app.include_router(public.router)
app.include_router(stats.router)

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-cache"})


@app.get("/share/{slug}", include_in_schema=False)
@app.get("/agent/{slug}", include_in_schema=False)
def spa_public_page(slug: str):
    """Serve the SPA shell for pretty public URLs (/share/:slug and /agent/:slug)."""
    return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-cache"})


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    icon = STATIC_DIR / "img" / "favicon.svg"
    if icon.exists():
        return FileResponse(icon, media_type="image/svg+xml")
    return JSONResponse(status_code=404, content={"detail": "not found"})
