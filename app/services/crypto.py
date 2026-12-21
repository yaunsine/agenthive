"""Symmetric encryption helpers for secrets stored at rest."""
from __future__ import annotations

import base64
import hashlib
import json

from cryptography.fernet import Fernet, InvalidToken

from ..config import SECRET_KEY

MASK = "••••••••"


def _fernet() -> Fernet:
    digest = hashlib.sha256(("agenthive::" + SECRET_KEY).encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_text(value: str | None) -> str | None:
    if not value:
        return None
    return _fernet().encrypt(value.encode("utf-8")).decode("utf-8")


def decrypt_text(value: str | None) -> str:
    if not value:
        return ""
    try:
        return _fernet().decrypt(value.encode("utf-8")).decode("utf-8")
    except (InvalidToken, ValueError):
        return ""


def encrypt_json(data: dict | None) -> str | None:
    if data is None:
        return None
    return encrypt_text(json.dumps(data, ensure_ascii=False))


def decrypt_json(value: str | None) -> dict:
    raw = decrypt_text(value)
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        return {}


def mask_secret(value: str | None) -> str:
    return MASK if value else ""


def merge_masked_map(incoming: dict | None, existing: dict) -> dict[str, str]:
    """Keep existing secret values when the client sends back the mask."""
    result: dict[str, str] = {}
    for key, val in (incoming or {}).items():
        key = str(key).strip()
        if not key:
            continue
        if val == MASK:
            result[key] = str(existing.get(key, ""))
        else:
            result[key] = str(val or "")
    return result
