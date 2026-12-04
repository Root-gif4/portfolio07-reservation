"""API の共通の前処理：CSRF 対策・ログイン中のスタッフ・権限・接続元。"""

from __future__ import annotations

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .errors import Forbidden, Unauthorized
from .models import Staff
from .security import staff_from_token

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


def check_csrf(request: Request) -> None:
    """書き換えの API は独自のヘッダーを必須にする（ほかのサイトからは付けられない）。"""
    s = get_settings()
    if request.method in UNSAFE_METHODS and request.headers.get(s.csrf_header) != s.csrf_value:
        raise Forbidden("不正なリクエストです（画面から操作してください）。")


def current_staff(request: Request, db: Session = Depends(get_db)) -> Staff:
    check_csrf(request)
    staff = staff_from_token(db, request.cookies.get(get_settings().cookie_name))
    if staff is None:
        raise Unauthorized("ログインしてください。")
    return staff


def owner_only(staff: Staff = Depends(current_staff)) -> Staff:
    if staff.role != "owner":
        raise Forbidden("この操作は店長だけができます。")
    return staff


def client_ip(request: Request) -> str:
    return (request.client.host if request.client else "")[:45]
