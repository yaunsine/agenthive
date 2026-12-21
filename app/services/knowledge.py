"""Knowledge base ingestion and retrieval.

Internal knowledge bases use a dependency-free BM25 implementation that is tuned
for Chinese text (character bigrams) and English words. External knowledge bases
(RAGFlow / Dify) are queried live through their retrieval APIs.
"""
from __future__ import annotations

import asyncio
import io
import json
import math
import re
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable

import httpx
from bs4 import BeautifulSoup
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Chunk, Document, KnowledgeBase
from .crypto import decrypt_text

CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+")
WORD_RE = re.compile(r"[a-z0-9]+(?:[._-][a-z0-9]+)*")

CHUNK_SIZE = 680
CHUNK_OVERLAP = 90


# ---------------------------------------------------------------------------
# Text processing
# ---------------------------------------------------------------------------
def tokenize(text: str) -> list[str]:
    lowered = (text or "").lower()
    tokens: list[str] = []
    for match in WORD_RE.finditer(lowered):
        tokens.append(match.group())
    for seq in CJK_RE.findall(lowered):
        if len(seq) == 1:
            tokens.append(seq)
        else:
            tokens.extend(seq[i : i + 2] for i in range(len(seq) - 1))
    return tokens


def normalize_text(text: str) -> str:
    text = (text or "").replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def chunk_text(text: str, chunk_size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> list[str]:
    text = normalize_text(text)
    if not text:
        return []
    if len(text) <= chunk_size:
        return [text]

    chunks: list[str] = []
    start = 0
    length = len(text)
    separators = ("\n\n", "\n", "。", "！", "？", "；", ". ", "! ", "? ", "; ", "，")
    while start < length:
        end = min(start + chunk_size, length)
        if end < length:
            window = text[start:end]
            best_cut = -1
            for sep in separators:
                idx = window.rfind(sep)
                if idx > best_cut:
                    best_cut = idx
            if best_cut >= int(chunk_size * 0.55):
                end = start + best_cut + 1
        piece = text[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= length:
            break
        next_start = max(end - overlap, start + 1)
        # Move forward to the next sentence boundary within the overlap window.
        boundary = re.search(r"[。！？\n.!?]", text[next_start:end])
        if boundary and next_start + boundary.start() + 1 < end:
            next_start = next_start + boundary.start() + 1
        start = next_start
    return chunks


def split_sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[。！？!?；;\n])", text)
    return [p.strip() for p in parts if p and p.strip()]


# ---------------------------------------------------------------------------
# Ingestion
# ---------------------------------------------------------------------------
def add_document(
    db: Session,
    kb: KnowledgeBase,
    *,
    name: str,
    content: str,
    source_type: str = "text",
    mime: str = "text/plain",
) -> Document:
    content = normalize_text(content)
    chunks = chunk_text(content)
    doc = Document(
        kb_id=kb.id,
        name=(name or "未命名文档")[:240],
        source_type=source_type,
        mime=mime[:100],
        size=len(content.encode("utf-8")),
        content=content,
        chunk_count=len(chunks),
    )
    db.add(doc)
    db.flush()
    for idx, piece in enumerate(chunks):
        db.add(Chunk(kb_id=kb.id, document_id=doc.id, idx=idx, content=piece, char_len=len(piece)))
    kb.updated_at = datetime.now(timezone.utc).replace(tzinfo=None)
    return doc


def decode_text_bytes(data: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "gb18030", "big5", "latin-1"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="ignore")


def html_to_text(html: str) -> tuple[str, str]:
    soup = BeautifulSoup(html, "lxml")
    for tag in soup(["script", "style", "noscript", "nav", "footer", "header", "svg"]):
        tag.decompose()
    title = soup.title.get_text(strip=True) if soup.title else ""
    text = soup.get_text("\n")
    text = re.sub(r"\n\s*\n+", "\n\n", text)
    return title, normalize_text(text)


def extract_file(filename: str, data: bytes) -> tuple[str, str]:
    """Return (text, mime) extracted from an uploaded file."""
    ext = Path(filename).suffix.lower()
    if ext in {".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".yaml", ".yml", ".log", ".xml"}:
        return decode_text_bytes(data), "text/plain"
    if ext in {".html", ".htm"}:
        _, text = html_to_text(decode_text_bytes(data))
        return text, "text/html"
    if ext == ".pdf":
        try:
            from pypdf import PdfReader
        except ImportError as exc:  # pragma: no cover
            raise ValueError("服务器未安装 pypdf，无法解析 PDF") from exc
        reader = PdfReader(io.BytesIO(data))
        pages = [(page.extract_text() or "").strip() for page in reader.pages]
        return "\n\n".join(p for p in pages if p), "application/pdf"
    if ext == ".docx":
        try:
            from docx import Document as DocxDocument
        except ImportError as exc:  # pragma: no cover
            raise ValueError("服务器未安装 python-docx，无法解析 DOCX") from exc
        document = DocxDocument(io.BytesIO(data))
        paragraphs = [p.text.strip() for p in document.paragraphs if p.text.strip()]
        for table in document.tables:
            for row in table.rows:
                cells = [c.text.strip() for c in row.cells]
                if any(cells):
                    paragraphs.append(" | ".join(cells))
        return "\n\n".join(paragraphs), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    raise ValueError("暂不支持该文件格式，请上传 TXT / Markdown / PDF / DOCX / CSV / JSON / HTML")


# ---------------------------------------------------------------------------
# Internal BM25 retrieval
# ---------------------------------------------------------------------------
def _bm25_for_kb(db: Session, kb: KnowledgeBase, query: str, top_k: int) -> list[dict]:
    rows = db.execute(
        select(Chunk.id, Chunk.document_id, Chunk.content, Chunk.char_len, Document.name)
        .join(Document, Document.id == Chunk.document_id)
        .where(Chunk.kb_id == kb.id)
    ).all()
    if not rows:
        return []
    q_tokens = tokenize(query)
    if not q_tokens:
        return []
    q_counter = Counter(q_tokens)
    docs_tokens: list[Counter] = []
    df: Counter = Counter()
    total_len = 0
    for _cid, _did, content, char_len, _doc_name in rows:
        counts = Counter(tokenize(content))
        docs_tokens.append(counts)
        for token in counts:
            df[token] += 1
        total_len += char_len or len(content)
    n_docs = len(rows)
    avg_len = total_len / max(n_docs, 1) or 1.0
    k1, b = 1.5, 0.75
    query_lower = query.strip().lower()
    scored: list[tuple[float, int]] = []
    for i, row in enumerate(rows):
        counts = docs_tokens[i]
        dl = row.char_len or len(row.content)
        score = 0.0
        for token, qf in q_counter.items():
            tf = counts.get(token, 0)
            if not tf:
                continue
            idf = math.log(1 + (n_docs - df[token] + 0.5) / (df[token] + 0.5))
            denom = tf + k1 * (1 - b + b * dl / avg_len)
            score += idf * (tf * (k1 + 1) / denom) * (1 + 0.2 * min(qf, 3))
        if score <= 0:
            continue
        content_lower = row.content.lower()
        name_lower = (row.name or "").lower()
        if len(query_lower) >= 2:
            phrase_hits = content_lower.count(query_lower)
            if phrase_hits:
                score += 1.2 + 0.35 * min(phrase_hits, 4)
            if query_lower in name_lower:
                score += 1.0
            # Individual query terms appearing in the document title.
            for token in q_counter:
                if len(token) >= 2 and token in name_lower:
                    score += 0.25
        scored.append((score, i))
    scored.sort(key=lambda item: item[0], reverse=True)
    results: list[dict] = []
    for raw, idx in scored[:top_k]:
        row = rows[idx]
        normalized = raw / (raw + 7.0) if raw > 0 else 0.0
        results.append(
            {
                "kb_id": kb.id,
                "kb_name": kb.name,
                "doc_id": row.document_id,
                "doc_name": row.name,
                "content": row.content,
                "score": round(normalized, 4),
                "raw_score": round(raw, 4),
                "kind": "internal",
            }
        )
    return results


# ---------------------------------------------------------------------------
# External retrieval (RAGFlow / Dify)
# ---------------------------------------------------------------------------
async def _search_ragflow(kb: KnowledgeBase, query: str, top_k: int) -> list[dict]:
    api_key = decrypt_text(kb.api_key_enc)
    if not api_key:
        raise ValueError("未配置 API Key")
    endpoint = (kb.endpoint or "").rstrip("/")
    if endpoint.endswith("/api/v1/retrieval"):
        url = endpoint
    elif endpoint.endswith("/api/v1"):
        url = endpoint + "/retrieval"
    else:
        url = endpoint + "/api/v1/retrieval"
    payload = {
        "question": query,
        "dataset_ids": [kb.dataset_id],
        "top_k": top_k,
        "similarity_threshold": 0.15,
        "vector_similarity_weight": 0.3,
    }
    async with httpx.AsyncClient(timeout=25) as client:
        resp = await client.post(url, json=payload, headers={"Authorization": f"Bearer {api_key}"})
        resp.raise_for_status()
        data = resp.json()
    chunks = (data.get("data") or {}).get("chunks") or []
    results = []
    for item in chunks[:top_k]:
        content = item.get("content") or item.get("content_with_weight") or ""
        if not content:
            continue
        similarity = item.get("similarity") or item.get("similarity_score") or 0.0
        try:
            similarity = float(similarity)
        except (TypeError, ValueError):
            similarity = 0.0
        results.append(
            {
                "kb_id": kb.id,
                "kb_name": kb.name,
                "doc_id": None,
                "doc_name": item.get("document_keyword") or item.get("docnm_kwd") or item.get("document_name") or "外部文档",
                "content": content,
                "score": round(max(0.0, min(1.0, similarity)), 4),
                "kind": "external",
            }
        )
    return results


async def _search_dify(kb: KnowledgeBase, query: str, top_k: int) -> list[dict]:
    api_key = decrypt_text(kb.api_key_enc)
    if not api_key:
        raise ValueError("未配置 API Key")
    endpoint = (kb.endpoint or "").rstrip("/")
    url = f"{endpoint}/datasets/{kb.dataset_id}/retrieve"
    payload = {
        "query": query,
        "retrieval_model": {
            "search_method": "hybrid_search",
            "reranking_enable": False,
            "top_k": top_k,
            "score_threshold_enabled": False,
        },
    }
    async with httpx.AsyncClient(timeout=25) as client:
        resp = await client.post(url, json=payload, headers={"Authorization": f"Bearer {api_key}"})
        resp.raise_for_status()
        data = resp.json()
    records = data.get("records") or []
    results = []
    for item in records[:top_k]:
        segment = item.get("segment") or {}
        content = segment.get("content") or ""
        if not content:
            continue
        score = item.get("score") or 0.0
        try:
            score = float(score)
        except (TypeError, ValueError):
            score = 0.0
        results.append(
            {
                "kb_id": kb.id,
                "kb_name": kb.name,
                "doc_id": None,
                "doc_name": (item.get("document") or {}).get("name") or "外部文档",
                "content": content,
                "score": round(max(0.0, min(1.0, score)), 4),
                "kind": "external",
            }
        )
    return results


async def _search_external(kb: KnowledgeBase, query: str, top_k: int) -> list[dict]:
    if kb.provider == "ragflow":
        return await _search_ragflow(kb, query, top_k)
    if kb.provider == "dify":
        return await _search_dify(kb, query, top_k)
    raise ValueError("未知的外部知识库类型")


# ---------------------------------------------------------------------------
# Unified retrieval
# ---------------------------------------------------------------------------
async def search_knowledge(
    db: Session, kb_ids: Iterable[int], query: str, top_k: int = 5
) -> tuple[list[dict], list[str]]:
    """Search several knowledge bases. Returns (results, errors)."""
    ids = list(dict.fromkeys(int(k) for k in kb_ids))
    kbs: list[KnowledgeBase] = []
    for kb_id in ids:
        kb = db.get(KnowledgeBase, kb_id)
        if kb:
            kbs.append(kb)
    if not kbs or not (query or "").strip():
        return [], []
    top_k = max(1, min(int(top_k or 5), 12))
    results: list[dict] = []
    errors: list[str] = []
    external_jobs = []
    for kb in kbs:
        if kb.kind == "internal":
            results.extend(_bm25_for_kb(db, kb, query, top_k))
        else:
            external_jobs.append(kb)

    if external_jobs:
        outcomes = await asyncio.gather(
            *[_search_external(kb, query, top_k) for kb in external_jobs], return_exceptions=True
        )
        for kb, outcome in zip(external_jobs, outcomes):
            if isinstance(outcome, Exception):
                message = str(outcome) or outcome.__class__.__name__
                errors.append(f"知识库《{kb.name}》：{message}")
            else:
                results.extend(outcome)

    results.sort(key=lambda item: item.get("score", 0), reverse=True)
    return results[:top_k], errors


def format_search_context(results: list[dict]) -> str:
    lines = []
    for i, item in enumerate(results, 1):
        snippet = item["content"].replace("\n", " ").strip()
        lines.append(f"[{i}] 来源：《{item['doc_name']}》（知识库：{item['kb_name']}）\n{snippet}")
    return "\n\n".join(lines) if lines else "未检索到相关内容。"


def search_summary(results: list[dict]) -> list[dict]:
    """Compact results for traces / UI (trim long chunks)."""
    compact = []
    for item in results[:5]:
        compact.append(
            {
                "kb_name": item.get("kb_name"),
                "doc_name": item.get("doc_name"),
                "score": item.get("score"),
                "excerpt": (item.get("content") or "")[:220],
            }
        )
    return compact


def utc_iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()
