"""ログイン・ログアウト・自分の情報・パスワード変更（お店のスタッフ）。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from .. import security
from ..config import get_settings
from ..db import get_db
from ..deps import check_csrf, current_staff
from ..errors import AppError, Unauthorized
from ..models import ROLE_LABELS, Staff
from ..schemas import LoginIn, PasswordChange

router = APIRouter(prefix="/api/auth", tags=["ログイン"])


def me_json(s: Staff) -> dict:
    return {"id": s.id, "name": s.name, "email": s.email, "role": s.role, "role_label": ROLE_LABELS[s.role],
            "is_owner": s.role == "owner", "bookable": s.bookable}


def _set_cookie(response: Response, token: str) -> None:
    st = get_settings()
    response.set_cookie(st.cookie_name, token, max_age=st.session_hours * 3600, httponly=True,
                        samesite="lax", secure=st.cookie_secure, path="/")


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    check_csrf(request)
    try:
        staff = security.authenticate(db, body.email, body.password)
    except Unauthorized:
        db.commit()   # 失敗の回数とロックは保存してから返す
        raise
    security.delete_session(db, request.cookies.get(get_settings().cookie_name))  # ログインのたびに作り直す
    token = security.create_session(db, staff)
    db.commit()
    _set_cookie(response, token)
    return me_json(staff)


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    check_csrf(request)
    st = get_settings()
    security.delete_session(db, request.cookies.get(st.cookie_name))
    db.commit()
    response.delete_cookie(st.cookie_name, path="/")
    response.status_code = 204
    return response


@router.get("/me")
def me(staff: Staff = Depends(current_staff)):
    return me_json(staff)


@router.post("/password", status_code=204)
def change_password(body: PasswordChange, response: Response, staff: Staff = Depends(current_staff),
                    db: Session = Depends(get_db)):
    if not security.verify_password(body.current_password, staff.password_hash):
        raise AppError("今のパスワードが違います。", field="current_password")
    if body.current_password == body.new_password:
        raise AppError("新しいパスワードは、今と違うものにしてください。", field="new_password")
    try:
        staff.password_hash = security.hash_password(body.new_password)
    except AppError as e:
        raise AppError(e.message, field="new_password") from None
    security.delete_staff_sessions(db, staff.id)
    token = security.create_session(db, staff)
    db.commit()
    _set_cookie(response, token)
    response.status_code = 204
    return response
