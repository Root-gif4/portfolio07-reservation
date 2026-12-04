"""予約の中心の処理：空き時間の計算・予約の作成／変更／取り消し・確認用リンク。

二重予約を防ぐ 3 段の守り：
1. 空き時間の一覧に出すのは、営業時間内・休みでない・ほかの予約と重ならない時間だけ
2. 予約するときは、対象のスタッフの行をロック（SELECT … FOR UPDATE）してから空きを計算し直す
3. それでも重なったときは、DB の除外制約（ex_bookings_no_overlap）が拒否する
"""

from __future__ import annotations

import hmac
import secrets
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import get_settings
from .errors import AppError, Conflict, NotFound
from .models import (ACTIVE_STATUSES, SLOT_MINUTES, STATUS_LABELS, Booking, BookingEvent, BookingItem, BusinessHours,
                     ClosedDay, Menu, ShopSettings, Staff, TimeOff)
from .security import now
from .timeutil import JST, as_jst, at, day_range, label, now_jst, today_jst

SLOT = timedelta(minutes=SLOT_MINUTES)


# ------------------------------------------------------------ お店の情報

def shop(db: Session) -> ShopSettings:
    s = db.get(ShopSettings, 1)
    if s is None:
        raise AppError("お店の設定がありません（見本データを入れるか、設定を保存してください）。", 500)
    return s


def bookable_staff(db: Session, staff_id: int | None = None) -> list[Staff]:
    q = select(Staff).where(Staff.active.is_(True), Staff.bookable.is_(True))
    if staff_id is not None:
        q = q.where(Staff.id == staff_id)
    return list(db.scalars(q.order_by(Staff.sort_order, Staff.id)))


def opening(db: Session, day: date) -> tuple[datetime, datetime] | str:
    """その日の営業時間（開店・閉店の日時）。休みなら理由の文字。"""
    closed = db.get(ClosedDay, day)
    if closed is not None:
        return f"臨時休業{'（' + closed.note + '）' if closed.note else ''}"
    h = db.get(BusinessHours, day.weekday())
    if h is None or h.closed:
        return "定休日"
    return at(day, h.open_time), at(day, h.close_time)


def _busy(db: Session, staff_ids: list[int], start: datetime, end: datetime,
          exclude_booking_id: int | None = None) -> dict[int, list[tuple[datetime, datetime]]]:
    """スタッフごとの、ふさがっている時間（有効な予約と休み）。"""
    busy: dict[int, list[tuple[datetime, datetime]]] = {sid: [] for sid in staff_ids}
    if not staff_ids:
        return busy
    q = select(Booking.staff_id, Booking.start_at, Booking.end_at).where(
        Booking.staff_id.in_(staff_ids), Booking.status.in_(ACTIVE_STATUSES),
        Booking.start_at < end, Booking.end_at > start)
    if exclude_booking_id is not None:
        q = q.where(Booking.id != exclude_booking_id)
    for sid, s, e in db.execute(q):
        busy[sid].append((s, e))
    for sid, s, e in db.execute(select(TimeOff.staff_id, TimeOff.start_at, TimeOff.end_at).where(
            TimeOff.staff_id.in_(staff_ids), TimeOff.start_at < end, TimeOff.end_at > start)):
        busy[sid].append((s, e))
    return busy


@dataclass
class DayAvailability:
    day: date
    reason: str                       # 予約できない理由（空なら予約できる日）
    slots: list[tuple[datetime, list[int]]]   # 始まりの時刻と、その時間に空いているスタッフ

    def to_json(self, with_staff: bool = False) -> dict:
        return {"date": self.day.isoformat(), "reason": self.reason,
                "slots": [{"time": f"{s:%H:%M}", **({"staff_ids": ids} if with_staff else {})} for s, ids in self.slots]}


MAX_MINUTES = 480   # 1 回の予約の長さの上限（合計）


@dataclass
class MenuSet:
    """1 回の予約で選んだメニュー（メインは 1 つまで＋追加メニュー）。"""
    menus: list[Menu]

    @property
    def ids(self) -> list[int]:
        return [m.id for m in self.menus]

    @property
    def name(self) -> str:
        return "＋".join(m.name for m in self.menus)

    @property
    def price(self) -> int:
        return sum(m.price for m in self.menus)

    @property
    def duration_min(self) -> int:
        return sum(m.duration_min for m in self.menus)


def resolve_menus(db: Session, menu_ids: list[int], *, for_shop: bool) -> MenuSet:
    """選んだメニューを確かめる：同じものを 2 回は選べない、メイン（追加でないもの）は 1 つまで、合計 8 時間まで。

    並びは「メイン → 追加メニュー（メニューの並び順）」にそろえる。
    """
    if len(set(menu_ids)) != len(menu_ids):
        raise AppError("同じメニューが 2 回選ばれています。", 422, "menu_ids")
    menus = [get_menu(db, i, for_shop=for_shop) for i in menu_ids]
    mains = [m for m in menus if not m.addon]
    if len(mains) > 1:
        raise AppError(f"「{mains[0].name}」と「{mains[1].name}」は一緒に選べません。"
                       "追加メニュー以外は 1 つだけ選んでください。", 422, "menu_ids")
    menus.sort(key=lambda m: (m.addon, m.sort_order, m.id))
    ms = MenuSet(menus)
    if ms.duration_min > MAX_MINUTES:
        raise AppError(f"合わせた時間が長すぎます（{MAX_MINUTES // 60} 時間まで）。", 422, "menu_ids")
    return ms


def booking_menus(db: Session, b: Booking) -> MenuSet:
    """今の予約のメニュー（非公開になったメニューでもよい）。"""
    ids = [i.menu_id for i in b.items] or [b.menu_id]
    return MenuSet([db.get(Menu, i) for i in ids])


def day_availability(db: Session, duration_min: int, day: date, staff_id: int | None, *, for_shop: bool = False,
                     exclude_booking_id: int | None = None) -> DayAvailability:
    """その日に予約を始められる時刻の一覧。

    お客さん：「何日先まで」「何分前まで」の決まりを守る。お店：今日より前でなければ入れられる。
    """
    settings = shop(db)
    today = today_jst()
    if day < today:
        return DayAvailability(day, "過ぎた日です", [])
    if not for_shop and day > today + timedelta(days=settings.days_ahead):
        return DayAvailability(day, f"{settings.days_ahead}日先までの予約を受け付けています", [])
    hours = opening(db, day)
    if isinstance(hours, str):
        return DayAvailability(day, hours, [])
    open_at, close_at = hours
    staff = bookable_staff(db, staff_id)
    if not staff:
        return DayAvailability(day, "予約を受けられるスタッフがいません", [])
    ids = [s.id for s in staff]
    busy = _busy(db, ids, open_at, close_at, exclude_booking_id)
    length = timedelta(minutes=duration_min)
    earliest = now_jst() + (timedelta(0) if for_shop else timedelta(minutes=settings.lead_minutes))
    slots: list[tuple[datetime, list[int]]] = []
    t = open_at
    while t + length <= close_at:
        if t >= earliest:
            free = [sid for sid in ids if all(not (s < t + length and e > t) for s, e in busy[sid])]
            if free:
                slots.append((t, free))
        t += SLOT
    reason = "" if slots else ("受付を締め切りました" if day == today else "空きがありません")
    return DayAvailability(day, reason, slots)


# ------------------------------------------------------------ 確認用リンク

def manage_token(booking: Booking) -> str:
    """お客さんの確認・変更用リンクの文字列。予約番号に、秘密の文字列で作った署名を付ける。

    DB には保存しないので、DB の中身が漏れてもリンクは作れない。前日のお知らせにも同じリンクを書ける。
    """
    sig = hmac.new(get_settings().app_secret.encode(), f"booking:{booking.id}:{booking.number}".encode(),
                   "sha256").hexdigest()[:32]
    return f"{booking.number}.{sig}"


def booking_from_token(db: Session, token: str) -> Booking:
    number, _, sig = token.partition(".")
    if not number or len(token) > 80:
        raise NotFound("予約が見つかりません。メールのリンクをもう一度開いてください。")
    b = db.scalar(select(Booking).where(Booking.number == number))
    if b is None or not hmac.compare_digest(manage_token(b), token):
        raise NotFound("予約が見つかりません。メールのリンクをもう一度開いてください。")
    return b


def manage_url(booking: Booking) -> str:
    return f"{get_settings().public_base_url}/booking/{manage_token(booking)}"


def _new_number(db: Session) -> str:
    for _ in range(20):
        n = "R" + "".join(secrets.choice("0123456789") for _ in range(6))
        if not db.scalar(select(Booking.id).where(Booking.number == n)):
            return n
    raise AppError("予約番号を作れませんでした。もう一度お試しください。", 500)


# ------------------------------------------------------------ 予約の作成・変更・取り消し

def customer_deadline(db: Session, b: Booking) -> datetime:
    return as_jst(b.start_at) - timedelta(hours=shop(db).cancel_hours)


def customer_can_modify(db: Session, b: Booking) -> bool:
    return b.status == "booked" and now_jst() < customer_deadline(db, b)


def _lock_staff(db: Session, staff_id: int | None) -> None:
    """同じ時間を同時に取り合っても順番に処理するよう、対象のスタッフの行をロックする（id 順でデッドロックを防ぐ）。"""
    q = select(Staff.id).where(Staff.active.is_(True), Staff.bookable.is_(True))
    if staff_id is not None:
        q = q.where(Staff.id == staff_id)
    list(db.scalars(q.order_by(Staff.id).with_for_update()))


def _pick_slot(db: Session, duration_min: int, start: datetime, staff_id: int | None, *, for_shop: bool,
               exclude_booking_id: int | None = None) -> int:
    """その時刻に入れるスタッフを決める。指名なしなら、その日の予約がいちばん少ない人。"""
    start = as_jst(start)
    if start.second or start.microsecond or start.minute % SLOT_MINUTES:
        raise AppError(f"開始の時刻は {SLOT_MINUTES} 分きざみで選んでください。", field="start_at")
    _lock_staff(db, staff_id)
    avail = day_availability(db, duration_min, start.date(), staff_id, for_shop=for_shop,
                             exclude_booking_id=exclude_booking_id)
    free = next((ids for t, ids in avail.slots if t == start), None)
    if not free:
        if staff_id is not None and not bookable_staff(db, staff_id):
            raise NotFound("その担当者は予約を受けていません。")
        raise Conflict(avail.reason if avail.reason and not avail.slots else
                       "その時間は予約が埋まっています。ほかの時間を選んでください。", field="start_at")
    if staff_id is not None:
        return staff_id
    lo, hi = day_range(start.date())
    counts = dict(db.execute(select(Booking.staff_id, func.count()).where(
        Booking.staff_id.in_(free), Booking.status.in_(ACTIVE_STATUSES), Booking.start_at >= lo,
        Booking.start_at < hi).group_by(Booking.staff_id)).all())
    order = {s.id: i for i, s in enumerate(bookable_staff(db))}
    return min(free, key=lambda sid: (counts.get(sid, 0), order.get(sid, 0)))


def _flush_or_conflict(db: Session) -> None:
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        if "ex_bookings_no_overlap" in str(exc.orig):
            raise Conflict("その時間は、ほんの少し前にほかの予約が入りました。ほかの時間を選んでください。",
                           field="start_at") from None
        raise


def event(db: Session, b: Booking, actor: str, summary: str) -> None:
    db.add(BookingEvent(booking_id=b.id, actor=actor[:60], summary=summary[:300]))


def get_menu(db: Session, menu_id: int, *, for_shop: bool) -> Menu:
    m = db.get(Menu, menu_id)
    if m is None or (not m.active and not for_shop):
        raise NotFound("メニューが見つかりません。", field="menu_id")
    return m


def _set_items(b: Booking, menus: MenuSet) -> None:
    b.menu_id, b.menu_name, b.price = menus.menus[0].id, menus.name[:200], menus.price
    b.items = [BookingItem(menu_id=m.id, name=m.name, price=m.price, duration_min=m.duration_min, sort=i)
               for i, m in enumerate(menus.menus)]


def create_booking(db: Session, *, menus: MenuSet, staff_id: int | None, nominated: bool, start: datetime,
                   name: str, kana: str, phone: str, email: str, note: str, staff_memo: str = "",
                   source: str, actor: str) -> Booking:
    start = as_jst(start)
    sid = _pick_slot(db, menus.duration_min, start, staff_id, for_shop=source == "shop")
    b = Booking(number=_new_number(db), staff_id=sid, nominated=staff_id is not None and nominated,
                start_at=start, end_at=start + timedelta(minutes=menus.duration_min), status="booked", source=source,
                customer_name=name, customer_kana=kana, phone=phone, email=email, request_note=note,
                staff_memo=staff_memo)
    _set_items(b, menus)
    db.add(b)
    _flush_or_conflict(db)
    staff = db.get(Staff, sid)
    event(db, b, actor, f"予約を受け付けました：{label(start)}・{menus.name}・担当 {staff.name}"
                        f"{'（指名）' if b.nominated else '（指名なし）'}")
    return b


def change_booking(db: Session, b: Booking, *, menus: MenuSet, staff_id: int | None, nominated: bool,
                   start: datetime, actor: str, for_shop: bool) -> str:
    """日時・担当・メニューを変える。変えた内容を文で返す（空なら変更なし）。"""
    if b.status != "booked":
        raise Conflict(f"「{STATUS_LABELS[b.status]}」の予約は変更できません。")
    start = as_jst(start)
    current = [i.menu_id for i in b.items] or [b.menu_id]
    same = (as_jst(b.start_at) == start and current == menus.ids and (staff_id is None or staff_id == b.staff_id))
    if same:
        return ""
    sid = _pick_slot(db, menus.duration_min, start, staff_id, for_shop=for_shop, exclude_booking_id=b.id)
    before = f"{label(b.start_at)}・{b.menu_name}・担当 {b.staff.name}"
    b.staff_id, b.nominated = sid, staff_id is not None and nominated
    _set_items(b, menus)
    b.start_at, b.end_at = start, start + timedelta(minutes=menus.duration_min)
    b.reminder_sent_at = None   # 日が変わったら、前日のお知らせを送り直す
    b.version += 1
    _flush_or_conflict(db)
    db.refresh(b)
    after = f"{label(b.start_at)}・{b.menu_name}・担当 {b.staff.name}"
    summary = f"予約を変更しました：{before} → {after}"
    event(db, b, actor, summary)
    return summary


def cancel_booking(db: Session, b: Booking, *, by: str, actor: str) -> None:
    if b.status != "booked":
        raise Conflict(f"「{STATUS_LABELS[b.status]}」の予約は取り消せません。")
    b.status, b.canceled_at, b.canceled_by = "canceled", now(), by
    b.version += 1
    event(db, b, actor, "予約を取り消しました" + ("（お客様が操作）" if by == "customer" else ""))


def set_status(db: Session, b: Booking, status: str, actor: str) -> None:
    """お店が来店・無断キャンセル・取り消しを記録する（予約済みに戻すこともできる）。"""
    if b.status == status:
        return
    if status == "booked":
        # 取り消した予約を戻すときは、その時間がまだ空いているかを DB が確かめる
        b.canceled_at, b.canceled_by = None, None
    elif status == "canceled":
        b.canceled_at, b.canceled_by = now(), "shop"
    else:
        b.canceled_at, b.canceled_by = None, None
    old = b.status
    b.status = status
    b.version += 1
    _flush_or_conflict(db)
    event(db, b, actor, f"状態を「{STATUS_LABELS[old]}」から「{STATUS_LABELS[status]}」にしました")


def check_version(obj, version: int) -> None:
    if obj.version != version:
        raise Conflict("ほかの人が先に更新しました。画面を開き直して、最新の内容を確かめてから保存してください。")


def booking_json(db: Session, b: Booking, *, for_shop: bool) -> dict:
    data = {
        "number": b.number, "status": b.status, "status_label": STATUS_LABELS[b.status],
        "start_at": as_jst(b.start_at).isoformat(), "end_at": as_jst(b.end_at).isoformat(),
        "menu": {"id": b.menu_id, "name": b.menu_name, "price": b.price,
                 "duration_min": int((b.end_at - b.start_at).total_seconds() // 60)},
        "items": [{"menu_id": i.menu_id, "name": i.name, "price": i.price, "duration_min": i.duration_min}
                  for i in b.items],
        "staff": {"id": b.staff_id, "name": b.staff.name}, "nominated": b.nominated,
        "customer_name": b.customer_name, "customer_kana": b.customer_kana, "phone": b.phone, "email": b.email,
        "request_note": b.request_note,
    }
    if for_shop:
        data.update({"id": b.id, "source": b.source, "staff_memo": b.staff_memo, "version": b.version,
                     "created_at": as_jst(b.created_at).isoformat(),
                     "canceled_by": b.canceled_by, "reminder_sent_at": as_jst(b.reminder_sent_at).isoformat()
                     if b.reminder_sent_at else None})
    else:
        data.update({"can_modify": customer_can_modify(db, b),
                     "deadline": customer_deadline(db, b).isoformat()})
    return data


def jst_day_bounds(start: date, days: int) -> tuple[datetime, datetime]:
    lo = at(start, datetime.min.time())
    return lo, lo + timedelta(days=days)


__all__ = ["JST"]
