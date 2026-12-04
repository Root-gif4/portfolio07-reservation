"""お店の設定の API：メニュー・スタッフ・営業時間と予約の決まり・臨時休業・スタッフの休み。

見るのはスタッフ全員。変えるのは店長だけ（スタッフの休みは、自分の分なら本人も入れられる）。
"""

from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import security, service
from ..db import get_db
from ..deps import current_staff, owner_only
from ..errors import AppError, Conflict, Forbidden, NotFound
from ..models import ROLE_LABELS, Booking, BusinessHours, ClosedDay, Menu, Staff, TimeOff
from ..schemas import ClosedDayIn, MenuIn, MenuUpdate, ShopSettingsIn, StaffIn, StaffUpdate, TimeOffIn
from ..timeutil import WEEKDAYS, as_jst, day_range, today_jst

router = APIRouter(prefix="/api/admin", tags=["お店の設定"])


# ------------------------------------------------------------ メニュー

def menu_json(m: Menu) -> dict:
    return {"id": m.id, "name": m.name, "description": m.description, "duration_min": m.duration_min,
            "price": m.price, "addon": m.addon, "active": m.active, "sort_order": m.sort_order, "version": m.version}


@router.get("/menus")
def list_menus(staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    return [menu_json(m) for m in db.scalars(select(Menu).order_by(Menu.sort_order, Menu.id))]


@router.post("/menus", status_code=201)
def create_menu(body: MenuIn, owner: Staff = Depends(owner_only), db: Session = Depends(get_db)):
    m = Menu(**body.model_dump())
    db.add(m)
    db.commit()
    return menu_json(m)


@router.put("/menus/{menu_id}")
def update_menu(menu_id: int, body: MenuUpdate, owner: Staff = Depends(owner_only), db: Session = Depends(get_db)):
    m = db.get(Menu, menu_id)
    if m is None:
        raise NotFound("メニューが見つかりません。")
    service.check_version(m, body.version)
    for k, v in body.model_dump(exclude={"version"}).items():
        setattr(m, k, v)
    m.version += 1
    db.commit()
    return menu_json(m)


# ------------------------------------------------------------ スタッフ

def staff_json(s: Staff) -> dict:
    return {"id": s.id, "name": s.name, "profile": s.profile, "bookable": s.bookable, "sort_order": s.sort_order,
            "active": s.active, "email": s.email or "", "role": s.role, "role_label": ROLE_LABELS[s.role],
            "can_login": bool(s.email and s.password_hash), "version": s.version,
            "last_login_at": as_jst(s.last_login_at).isoformat() if s.last_login_at else None}


@router.get("/staff")
def list_staff(staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    return [staff_json(s) for s in db.scalars(select(Staff).order_by(Staff.sort_order, Staff.id))]


def _apply_staff(db: Session, s: Staff, body: StaffIn, me: Staff) -> None:
    email = body.email or None
    if email and db.scalar(select(Staff.id).where(func.lower(Staff.email) == email, Staff.id != (s.id or 0))):
        raise Conflict("そのメールアドレスは、ほかのスタッフが使っています。", field="email")
    if s.id == me.id and (body.role != "owner" or not body.active):
        raise AppError("自分の権限を外したり、自分を使用停止にしたりはできません。", field="role")
    login_changed = (s.email != email or s.role != body.role or s.active != body.active)
    for k in ("name", "profile", "bookable", "sort_order", "active", "role"):
        setattr(s, k, getattr(body, k))
    s.email = email
    if body.password:
        try:
            s.password_hash = security.hash_password(body.password)
        except AppError as e:
            raise AppError(e.message, field="password") from None
        login_changed = True
    if not email:
        s.password_hash = None   # メールがない人はログインしない
    if s.id and login_changed:
        security.delete_staff_sessions(db, s.id)


@router.post("/staff", status_code=201)
def create_staff(body: StaffIn, owner: Staff = Depends(owner_only), db: Session = Depends(get_db)):
    s = Staff()
    _apply_staff(db, s, body, owner)
    db.add(s)
    db.commit()
    return staff_json(s)


@router.put("/staff/{staff_id}")
def update_staff(staff_id: int, body: StaffUpdate, owner: Staff = Depends(owner_only), db: Session = Depends(get_db)):
    s = db.get(Staff, staff_id)
    if s is None:
        raise NotFound("スタッフが見つかりません。")
    service.check_version(s, body.version)
    _apply_staff(db, s, body, owner)
    s.version += 1
    db.commit()
    return staff_json(s)


# ------------------------------------------------------------ 営業時間と予約の決まり

def settings_json(db: Session) -> dict:
    s = service.shop(db)
    hours = {h.weekday: h for h in db.scalars(select(BusinessHours))}
    return {"shop_name": s.shop_name, "phone": s.phone, "address": s.address, "intro": s.intro, "days_ahead": s.days_ahead,
            "lead_minutes": s.lead_minutes, "cancel_hours": s.cancel_hours, "reminder_hour": s.reminder_hour,
            "version": s.version,
            "hours": [{"weekday": i, "label": WEEKDAYS[i], "closed": hours[i].closed if i in hours else True,
                       "open_time": f"{hours[i].open_time:%H:%M}" if i in hours else "10:00",
                       "close_time": f"{hours[i].close_time:%H:%M}" if i in hours else "19:00"} for i in range(7)]}


@router.get("/settings")
def get_settings_(staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    return settings_json(db)


@router.put("/settings")
def update_settings(body: ShopSettingsIn, owner: Staff = Depends(owner_only), db: Session = Depends(get_db)):
    s = service.shop(db)
    service.check_version(s, body.version)
    if sorted(h.weekday for h in body.hours) != list(range(7)):
        raise AppError("月曜から日曜まで 1 つずつ送ってください。", field="hours")
    for h in body.hours:
        if not h.closed and h.open_time >= h.close_time:
            raise AppError(f"{WEEKDAYS[h.weekday]}曜日：閉店は開店より後の時刻にしてください。", field="hours")
        if h.open_time.minute % 30 or h.close_time.minute % 30:
            raise AppError(f"{WEEKDAYS[h.weekday]}曜日：時刻は 30 分きざみにしてください。", field="hours")
    for k, v in body.model_dump(exclude={"hours", "version"}).items():
        setattr(s, k, v)
    for h in body.hours:
        row = db.get(BusinessHours, h.weekday) or BusinessHours(weekday=h.weekday)
        row.closed, row.open_time, row.close_time = h.closed, h.open_time, h.close_time
        db.add(row)
    s.version += 1
    db.commit()
    return settings_json(db)


# ------------------------------------------------------------ 臨時休業

@router.get("/closed-days")
def list_closed(staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    return [{"date": c.day.isoformat(), "note": c.note}
            for c in db.scalars(select(ClosedDay).where(ClosedDay.day >= today_jst()).order_by(ClosedDay.day))]


@router.post("/closed-days", status_code=201)
def add_closed(body: ClosedDayIn, owner: Staff = Depends(owner_only), db: Session = Depends(get_db)):
    if body.day < today_jst():
        raise AppError("過ぎた日は休みにできません。", field="day")
    if db.get(ClosedDay, body.day):
        raise Conflict("その日はもう休みにしています。", field="day")
    db.add(ClosedDay(day=body.day, note=body.note))
    db.commit()
    return {"date": body.day.isoformat(), "note": body.note}


@router.delete("/closed-days/{day}", status_code=204)
def remove_closed(day: date, owner: Staff = Depends(owner_only), db: Session = Depends(get_db)):
    c = db.get(ClosedDay, day)
    if c is None:
        raise NotFound("その日の休みは見つかりません。")
    db.delete(c)
    db.commit()


# ------------------------------------------------------------ スタッフの休み

@router.post("/time-offs", status_code=201)
def add_time_off(body: TimeOffIn, me: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    if me.role != "owner" and body.staff_id != me.id:
        raise Forbidden("ほかのスタッフの休みは、店長だけが入れられます。")
    target = db.get(Staff, body.staff_id)
    if target is None:
        raise NotFound("スタッフが見つかりません。", field="staff_id")
    start, end = as_jst(body.start_at), as_jst(body.end_at)
    if start >= end:
        raise AppError("終わりは始まりより後にしてください。", field="end_at")
    # 予約が入っている時間は休みにできない（先に予約を移すか取り消す）
    clash = db.scalar(select(func.count()).select_from(Booking).where(
        Booking.staff_id == target.id, Booking.status == "booked", Booking.start_at < end, Booking.end_at > start)) or 0
    if clash:
        raise Conflict(f"その時間には {target.name} さんの予約が {clash} 件あります。先に予約を移すか取り消してください。",
                       field="start_at")
    o = TimeOff(staff_id=target.id, start_at=start, end_at=end, note=body.note)
    db.add(o)
    db.commit()
    return {"id": o.id}


@router.delete("/time-offs/{off_id}", status_code=204)
def remove_time_off(off_id: int, me: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    o = db.get(TimeOff, off_id)
    if o is None:
        raise NotFound("休みが見つかりません。")
    if me.role != "owner" and o.staff_id != me.id:
        raise Forbidden("ほかのスタッフの休みは、店長だけが消せます。")
    db.delete(o)
    db.commit()


@router.get("/time-offs")
def list_time_offs(days: int = 60, me: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    """今日からの休み（過ぎたものは出さない）。"""
    lo = day_range(today_jst())[0]
    hi = lo + timedelta(days=min(max(days, 1), 366))
    rows = db.scalars(select(TimeOff).where(TimeOff.end_at > lo, TimeOff.start_at < hi).order_by(TimeOff.start_at))
    return [{"id": o.id, "staff": {"id": o.staff_id, "name": o.staff.name}, "start_at": as_jst(o.start_at).isoformat(),
             "end_at": as_jst(o.end_at).isoformat(), "note": o.note,
             "can_delete": me.role == "owner" or o.staff_id == me.id} for o in rows]
