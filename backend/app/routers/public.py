"""お客さん向けの API（ログインなし）。

予約の確認・変更・取り消しは、メールのリンク（予約番号＋署名）を持っている人だけができる。
"""

from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import mailer, ratelimit, service
from ..db import get_db
from ..deps import check_csrf, client_ip
from ..errors import AppError
from ..models import BusinessHours, ClosedDay, Menu
from ..schemas import PublicBookingIn, PublicChangeIn
from ..timeutil import WEEKDAYS, today_jst

router = APIRouter(prefix="/api/public", tags=["お客さん"])
CUSTOMER = "お客様"


@router.get("/shop")
def shop_info(db: Session = Depends(get_db)):
    s = service.shop(db)
    today = today_jst()
    hours = {h.weekday: h for h in db.scalars(select(BusinessHours))}
    return {
        "shop_name": s.shop_name, "phone": s.phone, "address": s.address, "intro": s.intro,
        "days_ahead": s.days_ahead, "lead_minutes": s.lead_minutes, "cancel_hours": s.cancel_hours,
        "hours": [{"weekday": i, "label": WEEKDAYS[i], "closed": (h := hours.get(i)) is None or h.closed,
                   "open": f"{h.open_time:%H:%M}" if h else None, "close": f"{h.close_time:%H:%M}" if h else None}
                  for i in range(7)],
        "closed_days": [{"date": c.day.isoformat(), "note": c.note} for c in db.scalars(
            select(ClosedDay).where(ClosedDay.day >= today, ClosedDay.day <= today + timedelta(days=s.days_ahead))
            .order_by(ClosedDay.day))],
        "menus": [{"id": m.id, "name": m.name, "description": m.description, "duration_min": m.duration_min,
                   "price": m.price, "addon": m.addon} for m in db.scalars(
            select(Menu).where(Menu.active.is_(True)).order_by(Menu.sort_order, Menu.id))],
        "staff": [{"id": st.id, "name": st.name, "profile": st.profile} for st in service.bookable_staff(db)],
        "today": today.isoformat(),
    }


@router.get("/availability")
def availability(start: date, menu_ids: list[int] = Query(min_length=1, max_length=8), staff_id: int | None = None,
                 days: int = Query(7, ge=1, le=14), db: Session = Depends(get_db)):
    menus = service.resolve_menus(db, menu_ids, for_shop=False)
    return {"days": [service.day_availability(db, menus.duration_min, start + timedelta(days=i), staff_id).to_json()
                     for i in range(days)]}


@router.post("/bookings", status_code=201)
def create(body: PublicBookingIn, request: Request, db: Session = Depends(get_db)):
    check_csrf(request)
    ratelimit.hit("book", client_ip(request))
    if body.website:   # 人には見えない欄に入力がある＝ロボット
        raise AppError("送信できませんでした。画面を開き直してからお試しください。")
    menus = service.resolve_menus(db, body.menu_ids, for_shop=False)
    b = service.create_booking(db, menus=menus, staff_id=body.staff_id, nominated=body.staff_id is not None,
                               start=body.start_at, name=body.name, kana=body.kana, phone=body.phone,
                               email=body.email, note=body.note, source="web", actor=CUSTOMER)
    db.commit()            # 予約を先に確定してから、メールを送る
    mailer.send(db, b, "confirm")
    db.commit()
    return {**service.booking_json(db, b, for_shop=False), "token": service.manage_token(b)}


def _load(db: Session, token: str, request: Request):
    ratelimit.hit("manage", client_ip(request))
    return service.booking_from_token(db, token)


@router.get("/bookings/{token}")
def detail(token: str, request: Request, db: Session = Depends(get_db)):
    return service.booking_json(db, _load(db, token, request), for_shop=False)


def _check_deadline(db: Session, b) -> None:
    if not service.customer_can_modify(db, b):
        if b.status != "booked":
            raise AppError("この予約は、もう変更・取り消しができません。", 409)
        s = service.shop(db)
        msg = f"予約の {s.cancel_hours} 時間前を過ぎたため、ここからは変更・取り消しができません。"
        raise AppError(msg + (f"お手数ですが、お電話（{s.phone}）でご連絡ください。" if s.phone else ""), 409)


@router.put("/bookings/{token}")
def change(token: str, body: PublicChangeIn, request: Request, db: Session = Depends(get_db)):
    check_csrf(request)
    b = _load(db, token, request)
    _check_deadline(db, b)
    summary = service.change_booking(db, b, menus=service.booking_menus(db, b), staff_id=body.staff_id, nominated=body.staff_id is not None,
                                     start=body.start_at, actor=CUSTOMER, for_shop=False)
    db.commit()
    if summary:
        mailer.send(db, b, "change")
        db.commit()
    return service.booking_json(db, b, for_shop=False)


@router.post("/bookings/{token}/cancel")
def cancel(token: str, request: Request, db: Session = Depends(get_db)):
    check_csrf(request)
    b = _load(db, token, request)
    _check_deadline(db, b)
    service.cancel_booking(db, b, by="customer", actor=CUSTOMER)
    db.commit()
    mailer.send(db, b, "cancel")
    db.commit()
    return service.booking_json(db, b, for_shop=False)
