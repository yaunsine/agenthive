"""Authentication and profile routes."""
from __future__ import annotations

import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..config import ALLOW_REGISTRATION
from ..database import get_db
from ..models import User
from ..security import create_access_token, hash_password, verify_password
from ..services.serializers import user_public
from .deps import get_current_user

router = APIRouter(prefix="/api/auth", tags=["auth"])

USERNAME_RE = re.compile(r"^[a-zA-Z0-9_]{3,24}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class RegisterIn(BaseModel):
    username: str = Field(min_length=3, max_length=24)
    password: str = Field(min_length=6, max_length=72)
    display_name: str | None = Field(default=None, max_length=30)
    email: str | None = Field(default=None, max_length=120)


class LoginIn(BaseModel):
    username: str
    password: str


class ProfileIn(BaseModel):
    display_name: str | None = Field(default=None, max_length=30)
    avatar: str | None = Field(default=None, max_length=8)
    bio: str | None = Field(default=None, max_length=300)


@router.post("/register")
def register(payload: RegisterIn, db: Session = Depends(get_db)):
    if not ALLOW_REGISTRATION:
        raise HTTPException(status_code=403, detail="当前站点已关闭注册")
    username = payload.username.strip()
    if not USERNAME_RE.match(username):
        raise HTTPException(status_code=400, detail="用户名需为 3-24 位字母、数字或下划线")
    if db.query(User).filter(User.username == username).first():
        raise HTTPException(status_code=409, detail="该用户名已被使用，请换一个")
    email = (payload.email or "").strip().lower() or None
    if email:
        if not EMAIL_RE.match(email):
            raise HTTPException(status_code=400, detail="邮箱格式不正确")
        if db.query(User).filter(User.email == email).first():
            raise HTTPException(status_code=409, detail="该邮箱已注册")
    display_name = (payload.display_name or "").strip() or username
    user = User(
        username=username,
        email=email,
        password_hash=hash_password(payload.password),
        display_name=display_name[:30],
        avatar="🙂",
        bio="",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"token": create_access_token(user.id), "user": user_public(user)}


@router.post("/login")
def login(payload: LoginIn, db: Session = Depends(get_db)):
    identifier = payload.username.strip().lower()
    user = (
        db.query(User)
        .filter(or_(User.username == identifier, User.email == identifier))
        .first()
    )
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="用户名或密码不正确")
    return {"token": create_access_token(user.id), "user": user_public(user)}


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return {"user": user_public(user)}


@router.put("/me")
def update_me(payload: ProfileIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    fresh = db.get(User, user.id)
    if payload.display_name is not None:
        name = payload.display_name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="昵称不能为空")
        fresh.display_name = name[:30]
    if payload.avatar is not None and payload.avatar.strip():
        fresh.avatar = payload.avatar.strip()[:8]
    if payload.bio is not None:
        fresh.bio = payload.bio.strip()[:300]
    db.commit()
    db.refresh(fresh)
    return {"user": user_public(fresh)}
