"""パスワード（Argon2）とセッション、予約の確認用リンクの文字列。"""

from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .config import get_settings
from .errors import AppError, Unauthorized
from .models import Staff, StaffSession

_hasher = PasswordHasher()
# 見つからないときも同じくらい時間をかける（いるかいないかを応答時間で知られないように）
_DUMMY_HASH = _hasher.hash("dummy-password-for-timing")

MIN_PASSWORD = 10
MAX_PASSWORD = 128
LOGIN_FAILED = "メールアドレスまたはパスワードが違います。"


def now() -> datetime:
    return datetime.now(timezone.utc)


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def new_token() -> str:
    """推測できないランダムな文字列（セッション・予約の確認用リンク）。"""
    return secrets.token_urlsafe(32)


def hash_password(password: str) -> str:
    check_password_rules(password)
    return _hasher.hash(password)


def check_password_rules(password: str) -> None:
    if len(password) < MIN_PASSWORD:
        raise AppError(f"パスワードは {MIN_PASSWORD} 文字以上にしてください。", field="password")
    if len(password) > MAX_PASSWORD:
        raise AppError(f"パスワードは {MAX_PASSWORD} 文字以内にしてください。", field="password")
    if password.isdigit() or password.isalpha():
        raise AppError("パスワードには英字と数字（または記号）を混ぜてください。", field="password")


def verify_password(password: str, password_hash: str | None) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def authenticate(db: Session, email: str, password: str) -> Staff:
    """ログイン。続けて失敗するとしばらくロックする。失敗の理由は区別しない。"""
    s = get_settings()
    staff = db.scalar(select(Staff).where(func.lower(Staff.email) == email.strip().lower()))
    if staff is None or not staff.active or not staff.password_hash:
        verify_password(password, None)
        raise Unauthorized(LOGIN_FAILED)
    if staff.locked_until and staff.locked_until > now():
        verify_password(password, None)
        minutes = max(1, int((staff.locked_until - now()).total_seconds() // 60) + 1)
        raise Unauthorized(f"続けて失敗したため、ログインを一時的に止めています。約 {minutes} 分後にもう一度お試しください。")
    if not verify_password(password, staff.password_hash):
        staff.failed_logins += 1
        if staff.failed_logins >= s.max_failed_logins:
            staff.locked_until = now() + timedelta(minutes=s.lock_minutes)
            staff.failed_logins = 0
        raise Unauthorized(LOGIN_FAILED)
    staff.failed_logins = 0
    staff.locked_until = None
    staff.last_login_at = now()
    if _hasher.check_needs_rehash(staff.password_hash):
        staff.password_hash = _hasher.hash(password)
    return staff


def create_session(db: Session, staff: Staff) -> str:
    token = new_token()
    db.add(StaffSession(token_hash=sha256(token), staff_id=staff.id,
                        expires_at=now() + timedelta(hours=get_settings().session_hours)))
    db.execute(delete(StaffSession).where(StaffSession.expires_at < now()))  # 古いセッションの片付け
    return token


def staff_from_token(db: Session, token: str | None) -> Staff | None:
    if not token or len(token) > 200:
        return None
    sess = db.scalar(select(StaffSession).where(StaffSession.token_hash == sha256(token)))
    if sess is None or sess.expires_at <= now():
        return None
    staff = db.get(Staff, sess.staff_id)
    if staff is None or not staff.active or not staff.password_hash:
        return None
    return staff


def delete_session(db: Session, token: str | None) -> None:
    if token:
        db.execute(delete(StaffSession).where(StaffSession.token_hash == sha256(token)))


def delete_staff_sessions(db: Session, staff_id: int) -> None:
    """パスワード変更・使用停止・権限変更のときは、その人のログインをすべて切る。"""
    db.execute(delete(StaffSession).where(StaffSession.staff_id == staff_id))
