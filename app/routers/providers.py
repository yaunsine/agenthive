"""Model provider configuration routes."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Agent, Provider, utcnow
from ..services.crypto import MASK, decrypt_text, encrypt_text
from ..services.llm import env_llm_config, provider_config, test_provider
from ..services.serializers import provider_public
from .deps import get_current_user

router = APIRouter(prefix="/api/providers", tags=["providers"])


class ProviderIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    base_url: str = Field(min_length=4, max_length=300)
    api_key: str | None = Field(default=None, max_length=400)
    models: list[str] = Field(default_factory=list)
    default_model: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=300)
    clear_api_key: bool = False


class ProviderTestIn(BaseModel):
    model: str | None = Field(default=None, max_length=120)


def _clean_models(models: list[str]) -> list[str]:
    cleaned: list[str] = []
    for item in models:
        value = str(item).strip()[:120]
        if value and value not in cleaned:
            cleaned.append(value)
    return cleaned[:20]


def _validate_url(url: str) -> str:
    url = url.strip()
    if not (url.startswith("http://") or url.startswith("https://")):
        raise HTTPException(status_code=400, detail="Base URL 需要以 http:// 或 https:// 开头")
    return url.rstrip("/")


@router.get("")
def list_providers(user=Depends(get_current_user), db: Session = Depends(get_db)):
    items = (
        db.query(Provider)
        .filter(Provider.owner_id == user.id)
        .order_by(Provider.id.asc())
        .all()
    )
    env = env_llm_config()
    return {
        "items": [provider_public(p) for p in items],
        "env": {
            "configured": env is not None,
            "model": env.model if env else "",
            "provider": env.provider_name if env else "",
        },
    }


@router.post("")
def create_provider(payload: ProviderIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="请填写服务商名称")
    base_url = _validate_url(payload.base_url)
    models = _clean_models(payload.models)
    default_model = (payload.default_model or "").strip() or (models[0] if models else "")
    if default_model and default_model not in models:
        models.insert(0, default_model)
    key = (payload.api_key or "").strip()
    provider = Provider(
        owner_id=user.id,
        name=name,
        base_url=base_url,
        api_key_enc=encrypt_text(key) if key and key != MASK else None,
        models_json=models,
        default_model=default_model,
        note=(payload.note or "").strip()[:300],
    )
    db.add(provider)
    db.commit()
    db.refresh(provider)
    return provider_public(provider)


@router.put("/{provider_id}")
def update_provider(provider_id: int, payload: ProviderIn, user=Depends(get_current_user), db: Session = Depends(get_db)):
    provider = db.get(Provider, provider_id)
    if not provider or provider.owner_id != user.id:
        raise HTTPException(status_code=404, detail="模型服务商不存在")
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="请填写服务商名称")
    provider.name = name
    provider.base_url = _validate_url(payload.base_url)
    models = _clean_models(payload.models)
    default_model = (payload.default_model or "").strip() or (models[0] if models else "")
    if default_model and default_model not in models:
        models.insert(0, default_model)
    provider.models_json = models
    provider.default_model = default_model
    provider.note = (payload.note or "").strip()[:300]
    if payload.clear_api_key:
        provider.api_key_enc = None
    elif payload.api_key and payload.api_key.strip() and payload.api_key.strip() != MASK:
        provider.api_key_enc = encrypt_text(payload.api_key.strip())
    db.commit()
    db.refresh(provider)
    return provider_public(provider)


@router.delete("/{provider_id}")
def delete_provider(provider_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    provider = db.get(Provider, provider_id)
    if not provider or provider.owner_id != user.id:
        raise HTTPException(status_code=404, detail="模型服务商不存在")
    # Agents referencing this provider fall back to auto resolution.
    db.query(Agent).filter(Agent.owner_id == user.id, Agent.provider_id == provider.id).update(
        {Agent.provider_id: None, Agent.use_demo: False}, synchronize_session=False
    )
    db.delete(provider)
    db.commit()
    return {"ok": True}


@router.post("/{provider_id}/test")
async def test_provider_route(
    provider_id: int,
    payload: ProviderTestIn | None = None,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    provider = db.get(Provider, provider_id)
    if not provider or provider.owner_id != user.id:
        raise HTTPException(status_code=404, detail="模型服务商不存在")
    model = (payload.model if payload else None) or provider.default_model or (provider.models_json or [""])[0]
    if not model:
        return {"ok": False, "message": "请先填写至少一个模型名称"}
    cfg = provider_config(provider, model)
    ok, message = await test_provider(cfg)
    return {"ok": ok, "message": message, "model": model, "has_api_key": bool(decrypt_text(provider.api_key_enc))}
