"""お店の管理画面の API：今日のようす・カレンダー・予約の一覧／登録／変更・状態の記録・メールの記録。

スタッフは全員、予約を見て登録・変更・状態の記録ができる。メニュー・スタッフ・営業設定は店長だけ（master.py）。
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import mailer, service
from ..db import get_db
from ..deps import current_staff
from ..errors import NotFound
from ..models import ACTIVE_STATUSES, STATUSES, Booking, BookingEvent, MailLog, Staff, TimeOff
from ..schemas import ShopBookingIn, ShopBookingUpdate, StatusIn
from ..timeutil import as_jst, at, day_range, now_jst, today_jst

router = APIRouter(prefix="/api/admin", tags=["お店"])


def _get(db: Session, booking_id: int) -> Booking:
    b = db.get(Booking, booking_id)
    if b is None:
        raise NotFound("予約が見つかりません。")
    return b


def _like(q: str) -> str:
    return "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


@router.get("/today")
def today(staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    """今日の予約と、明日・今週の件数。"""
    d = today_jst()
    lo, hi = day_range(d)
    items = db.scalars(select(Booking).where(Booking.start_at >= lo, Booking.start_at < hi,
                                             Booking.status != "canceled").order_by(Booking.start_at))

    def count(start: date, days: int) -> int:
        a, b = service.jst_day_bounds(start, days)
        return db.scalar(select(func.count()).select_from(Booking).where(
            Booking.start_at >= a, Booking.start_at < b, Booking.status.in_(ACTIVE_STATUSES))) or 0

    week_start = d - timedelta(days=d.weekday())
    hours = service.opening(db, d)
    return {
        "today": d.isoformat(),
        "hours": hours if isinstance(hours, str) else f"{hours[0]:%H:%M}〜{hours[1]:%H:%M}",
        "items": [service.booking_json(db, b, for_shop=True) for b in items],
        "counts": {"today": count(d, 1), "tomorrow": count(d + timedelta(days=1), 1),
                   "this_week": count(week_start, 7)},
        "mail_failed": db.scalar(select(func.count()).select_from(MailLog).where(
            MailLog.ok.is_(False), MailLog.created_at >= now_jst() - timedelta(days=7))) or 0,
    }


@router.get("/calendar")
def calendar(start: date, days: int = Query(7, ge=1, le=14), staff_id: int | None = None,
             staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    """週のカレンダー：日ごとの営業時間・予約（取り消しは除く）・スタッフの休み。"""
    lo, hi = service.jst_day_bounds(start, days)
    q = select(Booking).where(Booking.start_at < hi, Booking.end_at > lo, Booking.status != "canceled")
    t = select(TimeOff).where(TimeOff.start_at < hi, TimeOff.end_at > lo)
    if staff_id:
        q, t = q.where(Booking.staff_id == staff_id), t.where(TimeOff.staff_id == staff_id)
    bookings = [service.booking_json(db, b, for_shop=True) for b in db.scalars(q.order_by(Booking.start_at))]
    offs = [{"id": o.id, "staff": {"id": o.staff_id, "name": o.staff.name}, "start_at": as_jst(o.start_at).isoformat(),
             "end_at": as_jst(o.end_at).isoformat(), "note": o.note} for o in db.scalars(t.order_by(TimeOff.start_at))]
    out_days = []
    for i in range(days):
        d = start + timedelta(days=i)
        h = service.opening(db, d)
        out_days.append({"date": d.isoformat(), "closed": isinstance(h, str), "reason": h if isinstance(h, str) else "",
                         "open": None if isinstance(h, str) else f"{h[0]:%H:%M}",
                         "close": None if isinstance(h, str) else f"{h[1]:%H:%M}"})
    return {"days": out_days, "bookings": bookings, "time_offs": offs,
            "staff": [{"id": s.id, "name": s.name} for s in service.bookable_staff(db)]}


@router.get("/availability")
def availability(start: date, menu_ids: list[int] = Query(min_length=1, max_length=8), staff_id: int | None = None,
                 days: int = Query(1, ge=1, le=14), exclude_booking_id: int | None = None,
                 staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    """お店で登録するときの空き時間（受付の締め切りを気にしない）。"""
    menus = service.resolve_menus(db, menu_ids, for_shop=True)
    return {"days": [service.day_availability(db, menus.duration_min, start + timedelta(days=i), staff_id, for_shop=True,
                                              exclude_booking_id=exclude_booking_id).to_json(with_staff=True)
                     for i in range(days)]}


@router.get("/bookings")
def list_bookings(q: str = Query("", max_length=100), status: list[Literal[STATUSES]] = Query(default=[]),  # type: ignore[valid-type]
                  date_from: date | None = None, date_to: date | None = None, staff_id: int | None = None,
                  page: int = Query(1, ge=1), per_page: int = Query(30, ge=1, le=100),
                  staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    query = select(Booking)
    if q.strip():
        like = _like(q.strip())
        query = query.where(or_(Booking.customer_name.ilike(like, escape="\\"),
                                Booking.customer_kana.ilike(like, escape="\\"),
                                Booking.phone.ilike(like, escape="\\"), Booking.number.ilike(like, escape="\\")))
    if status:
        query = query.where(Booking.status.in_(status))
    if date_from:
        query = query.where(Booking.start_at >= day_range(date_from)[0])
    if date_to:
        query = query.where(Booking.start_at < day_range(date_to)[1])
    if staff_id:
        query = query.where(Booking.staff_id == staff_id)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = db.scalars(query.order_by(Booking.start_at.desc(), Booking.id.desc())
                      .limit(per_page).offset((page - 1) * per_page))
    return {"items": [service.booking_json(db, b, for_shop=True) for b in rows], "total": total, "page": page,
            "per_page": per_page}


def _detail(db: Session, b: Booking) -> dict:
    events = db.scalars(select(BookingEvent).where(BookingEvent.booking_id == b.id).order_by(BookingEvent.id))
    mails = db.scalars(select(MailLog).where(MailLog.booking_id == b.id).order_by(MailLog.id))
    return {**service.booking_json(db, b, for_shop=True),
            "events": [{"at": as_jst(e.created_at).isoformat(), "actor": e.actor, "summary": e.summary} for e in events],
            "mails": [{"at": as_jst(m.created_at).isoformat(), "kind": mailer.KINDS.get(m.kind, m.kind),
                       "to": m.to_address, "ok": m.ok} for m in mails]}


@router.get("/bookings/{booking_id}")
def get_booking(booking_id: int, staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    return _detail(db, _get(db, booking_id))


@router.post("/bookings", status_code=201)
def create_booking(body: ShopBookingIn, staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    menus = service.resolve_menus(db, body.menu_ids, for_shop=True)
    b = service.create_booking(db, menus=menus, staff_id=body.staff_id, nominated=body.nominated, start=body.start_at,
                               name=body.name, kana=body.kana, phone=body.phone, email=body.email, note=body.note,
                               staff_memo=body.staff_memo, source="shop", actor=staff.name)
    db.commit()
    if body.send_mail and b.email:
        mailer.send(db, b, "confirm")
        db.commit()
    return _detail(db, b)


@router.put("/bookings/{booking_id}")
def update_booking(booking_id: int, body: ShopBookingUpdate, staff: Staff = Depends(current_staff),
                   db: Session = Depends(get_db)):
    b = _get(db, booking_id)
    service.check_version(b, body.version)
    menus = service.resolve_menus(db, body.menu_ids, for_shop=True)
    changed = []
    for attr, value, name in (("customer_name", body.name, "名前"), ("customer_kana", body.kana, "ふりがな"),
                              ("phone", body.phone, "電話"), ("email", body.email, "メール"),
                              ("request_note", body.note, "ご要望"), ("staff_memo", body.staff_memo, "お店のメモ")):
        if getattr(b, attr) != value:
            setattr(b, attr, value)
            changed.append(name)
    if changed:
        b.version += 1
        service.event(db, b, staff.name, f"{'・'.join(changed)}を変更しました")
    summary = ""
    if b.status == "booked":
        nominated = (b.nominated if body.nominated is None else body.nominated) and body.staff_id is not None
        if body.staff_id is not None and body.staff_id == b.staff_id and nominated != b.nominated:
            b.nominated = nominated   # 担当はそのまま、指名の有無だけ変える
            b.version += 1
            service.event(db, b, staff.name, f"指名を{'あり' if nominated else 'なし'}にしました")
        summary = service.change_booking(db, b, menus=menus, staff_id=body.staff_id, nominated=nominated,
                                         start=body.start_at, actor=staff.name, for_shop=True)
    db.commit()
    if summary and body.send_mail and b.email:
        mailer.send(db, b, "change")
        db.commit()
    return _detail(db, b)


@router.patch("/bookings/{booking_id}/status")
def change_status(booking_id: int, body: StatusIn, staff: Staff = Depends(current_staff),
                  db: Session = Depends(get_db)):
    b = _get(db, booking_id)
    service.check_version(b, body.version)
    old = b.status
    service.set_status(db, b, body.status, staff.name)
    db.commit()
    if old == "booked" and body.status == "canceled" and body.send_mail and b.email:
        mailer.send(db, b, "cancel")
        db.commit()
    return _detail(db, b)


@router.get("/mails")
def mails(failed_only: bool = False, staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    q = select(MailLog, Booking.number).outerjoin(Booking, MailLog.booking_id == Booking.id)
    if failed_only:
        q = q.where(MailLog.ok.is_(False))
    rows = db.execute(q.order_by(MailLog.id.desc()).limit(100))
    return [{"at": as_jst(m.created_at).isoformat(), "kind": mailer.KINDS.get(m.kind, m.kind), "to": m.to_address,
             "subject": m.subject, "ok": m.ok, "booking_id": m.booking_id, "number": n} for m, n in rows]
