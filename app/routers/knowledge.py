"""Knowledge base routes: internal uploads and external retrieval connectors."""
from __future__ import annotations

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import MAX_UPLOAD_BYTES
from ..database import get_db
from ..models import Chunk, Document, KnowledgeBase, iso, utcnow
from ..services.crypto import MASK, encrypt_text
from ..services.knowledge import add_document, extract_file, html_to_text, search_knowledge
from ..services.serializers import knowledge_summary
from .deps import get_current_user

router = APIRouter(prefix="/api/knowledge-bases", tags=["knowledge"])


class KBIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    emoji: str | None = Field(default=None, max_length=8)
    kind: str = "internal"
    provider: str = "internal"
    endpoint: str | None = Field(default=None, max_length=400)
    dataset_id: str | None = Field(default=None, max_length=200)
    api_key: str | None = Field(default=None, max_length=400)
    clear_api_key: bool = False


class TextDocIn(BaseModel):
    name: str | None = Field(default=None, max_length=200)
    content: str = Field(min_length=1)


class UrlDocIn(BaseModel):
    url: str = Field(min_length=8, max_length=1000)


class SearchIn(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    top_k: int = 5


def _get_owned_kb(db: Session, kb_id: int, user_id: int) -> KnowledgeBase:
    kb = db.get(KnowledgeBase, kb_id)
    if not kb or kb.owner_id != user_id:
        raise HTTPException(status_code=404, detail="知识库不存在")
    return kb


def _doc_public(doc: Document) -> dict:
    return {
        "id": doc.id,
        "name": doc.name,
        "source_type": doc.source_type or "text",
        "mime": doc.mime or "text/plain",
        "size": int(doc.size or 0),
        "chunk_count": int(doc.chunk_count or 0),
        "preview": (doc.content or "")[:280],
        "created_at": iso(doc.created_at),
    }


@router.get("")
def list_kbs(user=Depends(get_current_user), db: Session = Depends(get_db)):
    kbs = (
        db.query(KnowledgeBase)
        .filter(KnowledgeBase.owner_id == user.id)
        .order_by(KnowledgeBase.updated_at.desc(), KnowledgeBase.id.desc())
        .all()
    )
    return {"items": [knowledge_summary(db, kb) for kb in kbs]}


@router.post("")
def create_kb(payload: KBIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="请填写知识库名称")
    kind = "external" if payload.kind == "external" else "internal"
    provider = payload.provider if payload.provider in ("ragflow", "dify") else "ragflow"
    endpoint = (payload.endpoint or "").strip().rstrip("/")
    dataset_id = (payload.dataset_id or "").strip()
    if kind == "external":
        if not endpoint.startswith(("http://", "https://")):
            raise HTTPException(status_code=400, detail="外部知识库需要填写以 http(s):// 开头的服务地址")
        if not dataset_id:
            raise HTTPException(status_code=400, detail="请填写外部知识库的数据集 ID")
        provider = provider if payload.provider in ("ragflow", "dify") else "ragflow"
    api_key = (payload.api_key or "").strip()
    kb = KnowledgeBase(
        owner_id=user.id,
        name=name,
        description=(payload.description or "").strip()[:500],
        emoji=(payload.emoji or "📚").strip()[:8] or "📚",
        kind=kind,
        provider=provider if kind == "external" else "internal",
        endpoint=endpoint if kind == "external" else "",
        dataset_id=dataset_id if kind == "external" else "",
        api_key_enc=encrypt_text(api_key) if kind == "external" and api_key else None,
        created_at=utcnow(),
        updated_at=utcnow(),
    )
    db.add(kb)
    db.commit()
    db.refresh(kb)
    return knowledge_summary(db, kb)


@router.get("/{kb_id}")
def get_kb(kb_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    kb = _get_owned_kb(db, kb_id, user.id)
    data = knowledge_summary(db, kb)
    docs = db.query(Document).filter(Document.kb_id == kb.id).order_by(Document.id.desc()).all()
    data["documents"] = [_doc_public(d) for d in docs]
    return data


@router.put("/{kb_id}")
def update_kb(kb_id: int, payload: KBIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    kb = _get_owned_kb(db, kb_id, user.id)
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="请填写知识库名称")
    kb.name = name
    kb.description = (payload.description or "").strip()[:500]
    kb.emoji = (payload.emoji or kb.emoji or "📚").strip()[:8] or "📚"
    if kb.kind == "external":
        endpoint = (payload.endpoint or "").strip().rstrip("/")
        if not endpoint.startswith(("http://", "https://")):
            raise HTTPException(status_code=400, detail="外部知识库需要填写以 http(s):// 开头的服务地址")
        dataset_id = (payload.dataset_id or "").strip()
        if not dataset_id:
            raise HTTPException(status_code=400, detail="请填写外部知识库的数据集 ID")
        if payload.provider not in ("ragflow", "dify"):
            raise HTTPException(status_code=400, detail="外部知识库类型仅支持 RAGFlow 或 Dify")
        kb.provider = payload.provider
        kb.endpoint = endpoint
        kb.dataset_id = dataset_id
        if payload.clear_api_key:
            kb.api_key_enc = None
        elif payload.api_key and payload.api_key.strip() and payload.api_key.strip() != MASK:
            kb.api_key_enc = encrypt_text(payload.api_key.strip())
    kb.updated_at = utcnow()
    db.commit()
    db.refresh(kb)
    return knowledge_summary(db, kb)


@router.delete("/{kb_id}")
def delete_kb(kb_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    kb = _get_owned_kb(db, kb_id, user.id)
    db.delete(kb)
    db.commit()
    return {"ok": True}


@router.post("/{kb_id}/documents/upload")
async def upload_document(
    kb_id: int,
    file: UploadFile = File(...),
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    kb = _get_owned_kb(db, kb_id, user.id)
    if kb.kind != "internal":
        raise HTTPException(status_code=400, detail="外部知识库不支持上传文档")
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="文件内容为空")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"文件超过大小限制（{MAX_UPLOAD_BYTES // 1024 // 1024} MB）")
    filename = (file.filename or "未命名文件").strip()
    try:
        text, mime = extract_file(filename, data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"文件解析失败：{exc}") from exc
    if not text.strip():
        raise HTTPException(status_code=400, detail="未能从文件中提取到文本内容")
    doc = add_document(db, kb, name=filename, content=text, source_type="file", mime=mime)
    db.commit()
    db.refresh(doc)
    return _doc_public(doc)


@router.post("/{kb_id}/documents/text")
def add_text_document(kb_id: int, payload: TextDocIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    kb = _get_owned_kb(db, kb_id, user.id)
    if kb.kind != "internal":
        raise HTTPException(status_code=400, detail="外部知识库不支持添加文档")
    content = payload.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="文本内容不能为空")
    if len(content.encode("utf-8")) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="文本内容超过大小限制")
    name = (payload.name or "").strip() or f"粘贴文本 {utcnow().strftime('%m-%d %H:%M')}"
    doc = add_document(db, kb, name=name, content=content, source_type="text", mime="text/plain")
    db.commit()
    db.refresh(doc)
    return _doc_public(doc)


@router.post("/{kb_id}/documents/url")
async def add_url_document(kb_id: int, payload: UrlDocIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    kb = _get_owned_kb(db, kb_id, user.id)
    if kb.kind != "internal":
        raise HTTPException(status_code=400, detail="外部知识库不支持导入网页")
    url = payload.url.strip()
    if not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="请输入以 http:// 或 https:// 开头的网页地址")
    try:
        async with httpx.AsyncClient(timeout=20, follow_redirects=True) as client:
            resp = await client.get(url, headers={"User-Agent": "AgentHive/1.0 Knowledge Importer"})
            resp.raise_for_status()
            if len(resp.content) > 3 * 1024 * 1024:
                raise HTTPException(status_code=413, detail="网页内容过大（超过 3MB）")
            title, text = html_to_text(resp.text)
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"网页抓取失败：{exc}") from exc
    if len(text.strip()) < 20:
        raise HTTPException(status_code=400, detail="未能从网页中提取到足够的正文内容")
    doc = add_document(
        db, kb, name=(title or url)[:240], content=text, source_type="url", mime="text/html"
    )
    db.commit()
    db.refresh(doc)
    return _doc_public(doc)


@router.delete("/{kb_id}/documents/{doc_id}")
def delete_document(kb_id: int, doc_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    kb = _get_owned_kb(db, kb_id, user.id)
    doc = db.get(Document, doc_id)
    if not doc or doc.kb_id != kb.id:
        raise HTTPException(status_code=404, detail="文档不存在")
    db.delete(doc)
    kb.updated_at = utcnow()
    db.commit()
    return {"ok": True}


@router.post("/{kb_id}/search")
async def search_kb(kb_id: int, payload: SearchIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    kb = _get_owned_kb(db, kb_id, user.id)
    top_k = max(1, min(12, int(payload.top_k or 5)))
    results, errors = await search_knowledge(db, [kb.id], payload.query.strip(), top_k=top_k)
    return {
        "results": [
            {
                "doc_name": r.get("doc_name"),
                "kb_name": r.get("kb_name"),
                "score": r.get("score"),
                "content": r.get("content"),
                "kind": r.get("kind"),
            }
            for r in results
        ],
        "errors": errors,
    }
