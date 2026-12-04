"""テーブルの定義（SQLAlchemy 2.x）。詳しくは docs/03_DB設計書.md。

いちばん大事な決まり：同じスタッフの同じ時間に、有効な予約（予約済み・来店済み）は 2 件入らない。
アプリで確かめるだけでなく、DB の除外制約（EXCLUDE USING gist）で保証する。
"""

from __future__ import annotations

from datetime import date, datetime, time

from sqlalchemy import (BigInteger, Boolean, CheckConstraint, Date, DateTime, ForeignKey, Index, Integer, String, Text,
                        Time, func, text)
from sqlalchemy.dialects.postgresql import ExcludeConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

ROLES = ("owner", "staff")
ROLE_LABELS = {"owner": "店長", "staff": "スタッフ"}

STATUSES = ("booked", "visited", "no_show", "canceled")
STATUS_LABELS = {"booked": "予約済み", "visited": "来店済み", "no_show": "無断キャンセル", "canceled": "取り消し"}
ACTIVE_STATUSES = ("booked", "visited")  # 時間をふさぐ予約

SOURCES = ("web", "shop")
SOURCE_LABELS = {"web": "Web", "shop": "お店で登録"}

SLOT_MINUTES = 30  # 予約の時間の区切り（メニューの時間もこの倍数）


def _in(col: str, values: tuple[str, ...]) -> str:
    return f"{col} IN (" + ",".join(f"'{v}'" for v in values) + ")"


class Base(DeclarativeBase):
    pass


class Staff(Base):
    """スタッフ。予約を受ける人（bookable）と、管理画面にログインする人を 1 つの表で持つ。"""

    __tablename__ = "staff"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(50), nullable=False)
    profile: Mapped[str] = mapped_column(String(300), nullable=False, default="")       # お客さんに見せる紹介
    bookable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)      # 予約を受ける
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # ログイン（メールがない人はログインしない）
    email: Mapped[str | None] = mapped_column(String(254))
    password_hash: Mapped[str | None] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(10), nullable=False, default="staff")
    failed_logins: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        CheckConstraint(_in("role", ROLES), name="ck_staff_role"),
        CheckConstraint("length(btrim(name)) > 0", name="ck_staff_name"),
        Index("uq_staff_email_lower", func.lower(text("email")), unique=True, postgresql_where=text("email IS NOT NULL")),
    )


class StaffSession(Base):
    """ログイン中のセッション。Cookie にはランダムな文字列を、DB にはその SHA-256 だけを保存する。"""

    __tablename__ = "staff_sessions"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    staff_id: Mapped[int] = mapped_column(ForeignKey("staff.id", ondelete="CASCADE"), nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class Menu(Base):
    __tablename__ = "menus"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(50), nullable=False)
    description: Mapped[str] = mapped_column(String(500), nullable=False, default="")    # 複数行でもよい
    duration_min: Mapped[int] = mapped_column(Integer, nullable=False)                  # 所要時間（分）
    # 追加メニュー（前髪カット・ヘッドスパなど）：ほかのメニューと一緒にいくつでも選べる。
    # 追加でないメニュー（カット・カラーなど）は、1 回の予約で 1 つだけ
    addon: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    price: Mapped[int] = mapped_column(Integer, nullable=False)                         # 料金（円・税込）
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)        # お客さんに見せる
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    __table_args__ = (
        CheckConstraint(f"duration_min BETWEEN {SLOT_MINUTES} AND 480 AND mod(duration_min, {SLOT_MINUTES}) = 0",
                        name="ck_menus_duration"),
        CheckConstraint("price BETWEEN 0 AND 1000000", name="ck_menus_price"),
        CheckConstraint("length(btrim(name)) > 0", name="ck_menus_name"),
    )


class BusinessHours(Base):
    """曜日ごとの営業時間（0＝月曜 … 6＝日曜）。"""

    __tablename__ = "business_hours"

    weekday: Mapped[int] = mapped_column(Integer, primary_key=True)
    closed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    open_time: Mapped[time] = mapped_column(Time, nullable=False)
    close_time: Mapped[time] = mapped_column(Time, nullable=False)

    __table_args__ = (
        CheckConstraint("weekday BETWEEN 0 AND 6", name="ck_hours_weekday"),
        CheckConstraint("open_time < close_time", name="ck_hours_order"),
    )


class ClosedDay(Base):
    """臨時休業日（年末年始など）。"""

    __tablename__ = "closed_days"

    day: Mapped[date] = mapped_column(Date, primary_key=True)
    note: Mapped[str] = mapped_column(String(100), nullable=False, default="")


class TimeOff(Base):
    """スタッフの休み・予約を受けない時間。"""

    __tablename__ = "time_offs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    staff_id: Mapped[int] = mapped_column(ForeignKey("staff.id", ondelete="CASCADE"), nullable=False, index=True)
    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    end_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    note: Mapped[str] = mapped_column(String(100), nullable=False, default="")

    staff: Mapped[Staff] = relationship()

    __table_args__ = (CheckConstraint("start_at < end_at", name="ck_time_offs_order"),)


class ShopSettings(Base):
    """お店の情報と予約の決まり（1 行だけ）。"""

    __tablename__ = "shop_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    shop_name: Mapped[str] = mapped_column(String(50), nullable=False)
    phone: Mapped[str] = mapped_column(String(20), nullable=False, default="")
    address: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    # お店の紹介（紹介ページに出す。改行してよい）
    intro: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    days_ahead: Mapped[int] = mapped_column(Integer, nullable=False, default=60)        # 何日先まで受けるか
    lead_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=60)      # 何分前まで受けるか
    cancel_hours: Mapped[int] = mapped_column(Integer, nullable=False, default=24)      # 何時間前まで変更・取り消しできるか
    reminder_hour: Mapped[int] = mapped_column(Integer, nullable=False, default=18)     # 前日の何時にお知らせを送るか
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    __table_args__ = (
        CheckConstraint("id = 1", name="ck_shop_single_row"),
        CheckConstraint("days_ahead BETWEEN 1 AND 365", name="ck_shop_days_ahead"),
        CheckConstraint("lead_minutes BETWEEN 0 AND 10080", name="ck_shop_lead"),
        CheckConstraint("cancel_hours BETWEEN 0 AND 168", name="ck_shop_cancel"),
        CheckConstraint("reminder_hour BETWEEN 0 AND 23", name="ck_shop_reminder"),
    )


class Booking(Base):
    __tablename__ = "bookings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    number: Mapped[str] = mapped_column(String(12), nullable=False, unique=True)        # お客さんに見せる予約番号
    menu_id: Mapped[int] = mapped_column(ForeignKey("menus.id", ondelete="RESTRICT"), nullable=False, index=True)
    staff_id: Mapped[int] = mapped_column(ForeignKey("staff.id", ondelete="RESTRICT"), nullable=False, index=True)
    nominated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)     # 指名あり
    # 予約したときのメニューの内容（あとでメニューを変えても、この予約は変わらない）
    # menu_id はいちばん目のメニュー、menu_name は「カット＋ヘッドスパ」、price は合計。1 つずつは booking_items
    menu_name: Mapped[str] = mapped_column(String(200), nullable=False)
    price: Mapped[int] = mapped_column(Integer, nullable=False)
    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    end_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="booked")
    source: Mapped[str] = mapped_column(String(10), nullable=False, default="web")
    customer_name: Mapped[str] = mapped_column(String(50), nullable=False)
    customer_kana: Mapped[str] = mapped_column(String(50), nullable=False, default="")
    phone: Mapped[str] = mapped_column(String(20), nullable=False)
    email: Mapped[str] = mapped_column(String(254), nullable=False, default="")
    request_note: Mapped[str] = mapped_column(String(500), nullable=False, default="")  # お客さんの要望
    staff_memo: Mapped[str] = mapped_column(String(1000), nullable=False, default="")   # お店だけのメモ
    canceled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    canceled_by: Mapped[str | None] = mapped_column(String(10))
    reminder_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(),
                                                 onupdate=func.now())

    menu: Mapped[Menu] = relationship()
    staff: Mapped[Staff] = relationship()
    items: Mapped[list["BookingItem"]] = relationship(order_by="BookingItem.sort", cascade="all, delete-orphan")

    __table_args__ = (
        CheckConstraint(_in("status", STATUSES), name="ck_bookings_status"),
        CheckConstraint(_in("source", SOURCES), name="ck_bookings_source"),
        CheckConstraint("start_at < end_at", name="ck_bookings_order"),
        CheckConstraint("(status = 'canceled') = (canceled_at IS NOT NULL)", name="ck_bookings_canceled_at"),
        CheckConstraint("canceled_by IS NULL OR canceled_by IN ('customer','shop')", name="ck_bookings_canceled_by"),
        CheckConstraint("length(btrim(customer_name)) > 0", name="ck_bookings_name"),
        # 同じスタッフの時間が重なる有効な予約を DB が拒否する（二重予約の防止）
        ExcludeConstraint(("staff_id", "="), (func.tstzrange(text("start_at"), text("end_at"), "[)"), "&&"),
                          name="ex_bookings_no_overlap", using="gist",
                          where=text("status IN ('booked','visited')")),
        Index("ix_bookings_start", "start_at"),
    )


class BookingItem(Base):
    """予約に含まれるメニュー（1 つずつ）。予約したときの名前・料金・時間を残す。"""

    __tablename__ = "booking_items"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    booking_id: Mapped[int] = mapped_column(ForeignKey("bookings.id", ondelete="CASCADE"), nullable=False, index=True)
    menu_id: Mapped[int] = mapped_column(ForeignKey("menus.id", ondelete="RESTRICT"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(50), nullable=False)
    price: Mapped[int] = mapped_column(Integer, nullable=False)
    duration_min: Mapped[int] = mapped_column(Integer, nullable=False)
    sort: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    __table_args__ = (
        CheckConstraint("price >= 0 AND duration_min > 0", name="ck_booking_items_values"),
    )


class BookingEvent(Base):
    """予約の経過（作成・変更・取り消し・来店・メール送信）。古い順に並べて見せる。"""

    __tablename__ = "booking_events"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    booking_id: Mapped[int] = mapped_column(ForeignKey("bookings.id", ondelete="CASCADE"), nullable=False, index=True)
    actor: Mapped[str] = mapped_column(String(60), nullable=False)          # 「お客様」かスタッフの名前
    summary: Mapped[str] = mapped_column(String(300), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class MailLog(Base):
    """送ったメールの記録（送れなかったものも残す）。"""

    __tablename__ = "mail_logs"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    booking_id: Mapped[int | None] = mapped_column(ForeignKey("bookings.id", ondelete="SET NULL"), index=True)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    to_address: Mapped[str] = mapped_column(String(254), nullable=False)
    subject: Mapped[str] = mapped_column(String(200), nullable=False)
    ok: Mapped[bool] = mapped_column(Boolean, nullable=False)
    error: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
