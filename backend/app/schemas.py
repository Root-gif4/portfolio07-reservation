"""API の入力の形とチェック（Pydantic）。知らない項目は受け付けない。"""

from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime, time
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}$")
PHONE_RE = re.compile(r"^(0\d{1,4}-?\d{1,4}-?\d{3,4}|\+\d{6,15})$")
# 全角の英数字と半角カナだけを直す（「（）」などの全角の記号はそのまま）
_WIDE = re.compile(r"[０-９Ａ-Ｚａ-ｚ｡-ﾟ]+")
_KANA = re.compile(r"^[ぁ-ゖァ-ヺー　 ]*$")


def _clean(v: str) -> str:
    v = _WIDE.sub(lambda m: unicodedata.normalize("NFKC", m.group()), v).strip()
    if any(unicodedata.category(ch) == "Cc" and ch not in "\n\t" for ch in v):
        raise ValueError("使えない文字（制御文字）が入っています")
    return v


def _required(v: str) -> str:
    if not v:
        raise ValueError("入力してください")
    return v


def _email(v: str) -> str:
    v = unicodedata.normalize("NFKC", _clean(v)).lower()
    if v and not EMAIL_RE.match(v):
        raise ValueError("メールアドレスの形ではありません（例：hanako@example.com）")
    return v


def _phone(v: str) -> str:
    v = unicodedata.normalize("NFKC", _clean(v))
    for dash in ("ー", "−", "‐", "－", "―"):
        v = v.replace(dash, "-")
    v = v.replace(" ", "")
    if v and not PHONE_RE.match(v):
        raise ValueError("電話番号の形ではありません（例：090-1234-5678）")
    return v


def _kana(v: str) -> str:
    v = _clean(v)
    if not _KANA.match(v):
        raise ValueError("ふりがなは、ひらがなかカタカナで入力してください")
    return v


Text = Annotated[str, AfterValidator(_clean)]
Name = Annotated[str, Field(max_length=50), AfterValidator(_clean), AfterValidator(_required)]
Kana = Annotated[str, Field(max_length=50), AfterValidator(_kana)]
Email = Annotated[str, Field(max_length=254), AfterValidator(_email)]
ReqEmail = Annotated[str, Field(max_length=254), AfterValidator(_email), AfterValidator(_required)]
Phone = Annotated[str, Field(max_length=20), AfterValidator(_phone), AfterValidator(_required)]
OptPhone = Annotated[str, Field(max_length=20), AfterValidator(_phone)]
Note500 = Annotated[str, Field(max_length=500), AfterValidator(_clean)]
Note1000 = Annotated[str, Field(max_length=1000), AfterValidator(_clean)]
Short100 = Annotated[str, Field(max_length=100), AfterValidator(_clean)]
Short300 = Annotated[str, Field(max_length=300), AfterValidator(_clean)]
MenuIds = Annotated[list[int], Field(min_length=1, max_length=8)]


class In(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---- お客さん

class CustomerIn(In):
    name: Name
    kana: Kana = ""
    phone: Phone
    email: ReqEmail
    note: Note500 = ""
    website: str = Field("", max_length=200)   # ロボット対策の見えない欄（人は入力しない）


class PublicBookingIn(CustomerIn):
    menu_ids: MenuIds                           # メニューは 1 つ＋追加メニューはいくつでも
    staff_id: int | None = None                 # None＝指名なし
    start_at: datetime                          # 日本時間の「2026-12-10T10:00」


class PublicChangeIn(In):
    staff_id: int | None = None
    start_at: datetime


# ---- お店

class LoginIn(In):
    email: Annotated[str, Field(max_length=254)]
    password: Annotated[str, Field(max_length=200)]


class PasswordChange(In):
    current_password: Annotated[str, Field(max_length=200)]
    new_password: Annotated[str, Field(max_length=200)]


class ShopBookingIn(In):
    """お店で登録する予約（電話など）。メールは任意、受付の締め切りに関係なく空いている時間に入れられる。"""
    menu_ids: MenuIds
    staff_id: int | None = None
    nominated: bool = False
    start_at: datetime
    name: Name
    kana: Kana = ""
    phone: Phone
    email: Email = ""
    note: Note500 = ""
    staff_memo: Note1000 = ""
    send_mail: bool = True


class ShopBookingUpdate(In):
    menu_ids: MenuIds
    staff_id: int | None = None                 # None＝空いている人
    nominated: bool | None = None               # None＝今のまま
    start_at: datetime
    name: Name
    kana: Kana = ""
    phone: Phone
    email: Email = ""
    note: Note500 = ""
    staff_memo: Note1000 = ""
    send_mail: bool = True
    version: int


class StatusIn(In):
    status: Literal["booked", "visited", "no_show", "canceled"]
    version: int
    send_mail: bool = True


class MenuIn(In):
    name: Name
    description: Note500 = ""                   # 改行して複数行にできる
    addon: bool = False
    duration_min: Annotated[int, Field(ge=30, le=480, multiple_of=30)]
    price: Annotated[int, Field(ge=0, le=1_000_000)]
    active: bool = True
    sort_order: Annotated[int, Field(ge=0, le=999)] = 0


class MenuUpdate(MenuIn):
    version: int


class StaffIn(In):
    name: Name
    profile: Short300 = ""
    bookable: bool = True
    sort_order: Annotated[int, Field(ge=0, le=999)] = 0
    active: bool = True
    email: Email = ""
    role: Literal["owner", "staff"] = "staff"
    password: Annotated[str, Field(max_length=200)] = ""   # 新しく決めるときだけ


class StaffUpdate(StaffIn):
    version: int


class HoursIn(In):
    weekday: Annotated[int, Field(ge=0, le=6)]
    closed: bool
    open_time: time
    close_time: time


class ShopSettingsIn(In):
    shop_name: Name
    phone: OptPhone = ""
    address: Annotated[str, Field(max_length=200), AfterValidator(_clean)] = ""
    intro: Annotated[str, Field(max_length=2000), AfterValidator(_clean)] = ""
    days_ahead: Annotated[int, Field(ge=1, le=365)]
    lead_minutes: Annotated[int, Field(ge=0, le=10080)]
    cancel_hours: Annotated[int, Field(ge=0, le=168)]
    reminder_hour: Annotated[int, Field(ge=0, le=23)]
    hours: list[HoursIn] = Field(min_length=7, max_length=7)
    version: int


class ClosedDayIn(In):
    day: date
    note: Short100 = ""


class TimeOffIn(In):
    staff_id: int
    start_at: datetime
    end_at: datetime
    note: Short100 = ""
