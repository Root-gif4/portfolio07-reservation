"""お客さんの予約：空き時間・予約・二重予約の防止・変更・取り消し・メール（UT-P01〜P16）。"""

from datetime import datetime, time, timedelta

import pytest
from conftest import HEADERS, customer, open_day
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError

from app import mailer, reminders
from app.models import Booking, ClosedDay, MailLog, TimeOff
from app.timeutil import JST, at, today_jst


def book(api, shop, day, hhmm, menu="cut", staff=None, **kw):
    return api.post("/api/public/bookings", {"menu_ids": [shop[m].id for m in menu.split("+")], "staff_id": shop[staff].id if staff else None,
                                             "start_at": f"{day.isoformat()}T{hhmm}", **customer(**kw)})


def slots(api, shop, day, menu="cut", staff=None):
    params = {"menu_ids": [shop[m].id for m in menu.split("+")], "start": day.isoformat(), "days": 1}
    if staff:
        params["staff_id"] = shop[staff].id
    d = api.get("/api/public/availability", params=params).json()["days"][0]
    return d["reason"], [s["time"] for s in d["slots"]]


# P01 お店の情報：公開のメニュー・予約を受けるスタッフだけ、営業時間
def test_shop_info(anon, shop, db):
    shop["long"].active = False
    db.commit()
    d = anon.get("/api/public/shop").json()
    assert [(m["name"], m["addon"]) for m in d["menus"]] == [("カット", False), ("ヘッドスパ", True), ("眉カット", True)]
    assert [s["name"] for s in d["staff"]] == ["店長", "スタッフA", "スタッフB"]
    assert d["hours"][1]["closed"] and d["hours"][0]["open"] == "10:00"
    assert "email" not in str(d["staff"])   # スタッフのメールは見せない


# P02 空き時間：営業時間の中で、メニューの長さが収まる 30 分きざみ。定休日・臨時休業・何日先まで
def test_availability_rules(anon, shop, db):
    day = open_day()
    reason, times = slots(anon, shop, day)
    assert reason == "" and times[0] == "10:00" and times[-1] == "18:00" and len(times) == 17
    _, long_times = slots(anon, shop, day, menu="long")
    assert long_times[-1] == "17:00"
    tue = day + timedelta(days=(1 - day.weekday()) % 7)
    assert slots(anon, shop, tue)[0] == "定休日"
    db.add(ClosedDay(day=day, note="研修"))
    db.commit()
    assert slots(anon, shop, day) == ("臨時休業（研修）", [])
    assert "30日先まで" in slots(anon, shop, today_jst() + timedelta(days=40))[0]
    assert slots(anon, shop, today_jst() - timedelta(days=1))[0] == "過ぎた日です"


# P03 予約すると、その時間が埋まる。指名なしは空いている人。休みの人には入らない
def test_booking_fills_slot(anon, shop, db):
    day = open_day()
    r = book(anon, shop, day, "10:00", staff="a")
    assert r.status_code == 201, r.text
    b = r.json()
    assert b["number"].startswith("R") and b["staff"]["name"] == "スタッフA" and b["nominated"]
    assert b["menu"]["price"] == 5500 and b["can_modify"]
    assert "10:00" not in slots(anon, shop, day, staff="a")[1]
    assert "10:30" not in slots(anon, shop, day, staff="a")[1]   # 60 分のメニューなので 10:30 からも重なる
    assert "11:00" in slots(anon, shop, day, staff="a")[1]
    assert "10:00" in slots(anon, shop, day)[1]                 # 指名なしなら、ほかの人が空いている
    db.add(TimeOff(staff_id=shop["owner"].id, start_at=at(day, time(10)), end_at=at(day, time(12))))
    db.commit()
    r = book(anon, shop, day, "10:00")   # 店長は休み・A は埋まっている → B
    assert r.json()["staff"]["name"] == "スタッフB" and not r.json()["nominated"]
    assert "10:00" not in slots(anon, shop, day)[1]               # 3 人とも埋まった


# P04 二重予約：同じ時間は 409。API を通さずに入れても DB の除外制約が拒否する
def test_double_booking_rejected(anon, shop, db):
    day = open_day()
    assert book(anon, shop, day, "13:00", staff="a").status_code == 201
    r = book(anon, shop, day, "13:30", staff="a")
    assert r.status_code == 409 and r.json()["field"] == "start_at"
    first = db.scalar(select(Booking))
    db.add(Booking(number="R999999", menu_id=first.menu_id, staff_id=first.staff_id, menu_name="x", price=0,
                   start_at=first.start_at + timedelta(minutes=30), end_at=first.end_at + timedelta(minutes=30),
                   customer_name="直接", phone="090-0000-0000"))
    with pytest.raises(IntegrityError) as e:
        db.commit()
    assert "ex_bookings_no_overlap" in str(e.value)
    db.rollback()
    # 取り消した予約の時間は、また予約できる
    first.status, first.canceled_at = "canceled", datetime.now(JST)
    db.commit()
    assert book(anon, shop, day, "13:00", staff="a").status_code == 201


# P05 指名なしは、その日の予約がいちばん少ない人に入る
def test_least_busy_staff(anon, shop):
    day = open_day()
    book(anon, shop, day, "10:00", staff="owner")
    book(anon, shop, day, "11:00", staff="owner")
    book(anon, shop, day, "10:00", staff="a")
    assert book(anon, shop, day, "15:00").json()["staff"]["name"] == "スタッフB"


# P06 受付の締め切り（何分前まで）・開始時刻のきざみ・営業時間外・存在しないメニュー
def test_booking_validation(anon, shop, db):
    day = open_day()
    assert book(anon, shop, day, "10:15").status_code == 400
    assert book(anon, shop, day, "18:30").status_code == 409        # 60 分では閉店を過ぎる
    assert book(anon, shop, day, "09:00").status_code == 409
    r = anon.post("/api/public/bookings", {"menu_ids": [999], "start_at": f"{day}T10:00", **customer()})
    assert r.status_code == 404
    shop["spa"].active = False
    db.commit()
    assert book(anon, shop, day, "10:00", menu="spa").status_code == 404   # 非公開のメニューは予約できない
    bad = [({"name": ""}, "お名前"), ({"email": "abc"}, "メールアドレスの形"), ({"phone": "12"}, "電話番号の形"),
           ({"kana": "Hanako"}, "ひらがなかカタカナ"), ({"note": "x" * 501}, "500 文字以内")]
    for kw, msg in bad:
        r = book(anon, shop, day, "10:00", **kw)
        assert r.status_code == 422 and msg in r.json()["message"], (kw, r.text)
    r = book(anon, shop, day, "10:00", phone="０９０ー１２３４ー５６７８", email="Hanako@Example.COM")
    assert r.status_code == 201 and r.json()["phone"] == "090-1234-5678" and r.json()["email"] == "hanako@example.com"


# P07 何分前まで：今日のもう過ぎた時間・締め切り前の時間は出さない
def test_lead_time(anon, shop, db):
    s = db.get(type(shop["owner"]).__mro__[0], shop["owner"].id)  # noqa: F841
    from app.models import ShopSettings
    settings = db.get(ShopSettings, 1)
    settings.lead_minutes = 60 * 24 * 5   # 5 日前まで
    db.commit()
    assert slots(anon, shop, open_day(2))[1] == []
    assert slots(anon, shop, open_day(7))[1] != []


# P08 受付のメールに、確認用のリンクが入る。リンクで見られ、改ざんしたリンクは 404
def test_confirmation_mail_and_link(anon, shop):
    day = open_day()
    b = book(anon, shop, day, "10:00", staff="a").json()
    assert len(mailer.OUTBOX) == 1
    mail = mailer.OUTBOX[0]
    body = mail.get_content()
    assert mail["To"] == "hanako@example.com" and b["number"] in mail["Subject"]
    assert f"/booking/{b['token']}" in body and "5,500円（税込）" in body and "スタッフA（ご指名）" in body
    assert anon.get(f"/api/public/bookings/{b['token']}").json()["number"] == b["number"]
    forged = b["token"][:-1] + ("0" if b["token"][-1] != "0" else "1")
    assert anon.get(f"/api/public/bookings/{forged}").status_code == 404
    assert anon.get(f"/api/public/bookings/{b['number']}").status_code == 404   # 予約番号だけでは開けない
    assert "staff_memo" not in anon.get(f"/api/public/bookings/{b['token']}").json()


# P09 お客さんの変更：別の時間へ。前の時間は空き、メールが届く。埋まっている時間へは 409
def test_customer_change(anon, shop):
    day = open_day()
    b = book(anon, shop, day, "10:00", staff="a").json()
    book(anon, shop, day, "14:00", staff="a", email="other@example.com")
    r = anon.put(f"/api/public/bookings/{b['token']}", {"staff_id": shop["a"].id, "start_at": f"{day}T14:00"})
    assert r.status_code == 409
    r = anon.put(f"/api/public/bookings/{b['token']}", {"staff_id": shop["a"].id, "start_at": f"{day}T16:00"})
    assert r.status_code == 200 and r.json()["start_at"].startswith(f"{day}T16:00")
    assert "10:00" in slots(anon, shop, day, staff="a")[1]
    assert "予約を変更しました" in mailer.OUTBOX[-1]["Subject"] or "変更" in mailer.OUTBOX[-1]["Subject"]
    # 自分の今の時間と少し重なる時間へも動かせる（自分の予約は数えない）
    r = anon.put(f"/api/public/bookings/{b['token']}", {"staff_id": shop["a"].id, "start_at": f"{day}T16:30"})
    assert r.status_code == 200


# P10 取り消し：時間が空き、メールが届き、2 回目はできない
def test_customer_cancel(anon, shop, db):
    day = open_day()
    b = book(anon, shop, day, "10:00", staff="a").json()
    r = anon.post(f"/api/public/bookings/{b['token']}/cancel")
    assert r.status_code == 200 and r.json()["status"] == "canceled" and not r.json()["can_modify"]
    assert "取り消し" in mailer.OUTBOX[-1]["Subject"]
    assert "10:00" in slots(anon, shop, day, staff="a")[1]
    assert anon.post(f"/api/public/bookings/{b['token']}/cancel").status_code == 409
    row = db.scalar(select(Booking))
    assert row.canceled_by == "customer"


# P11 変更・取り消しの期限（予約の 24 時間前まで）を過ぎたら、ここからはできない（電話の案内）
def test_deadline(anon, shop, db):
    day = open_day()
    b = book(anon, shop, day, "10:00", staff="a").json()
    row = db.scalar(select(Booking))
    soon = datetime.now(JST).replace(second=0, microsecond=0) + timedelta(hours=3)
    db.execute(text("UPDATE bookings SET start_at = :s, end_at = :e WHERE id = :i"),
               {"s": soon, "e": soon + timedelta(hours=1), "i": row.id})
    db.commit()
    d = anon.get(f"/api/public/bookings/{b['token']}").json()
    assert not d["can_modify"]
    r = anon.post(f"/api/public/bookings/{b['token']}/cancel")
    assert r.status_code == 409 and "お電話" in r.json()["message"] and "03-0000-0000" in r.json()["message"]


# P12 ロボット対策：見えない欄に入力があれば受け付けない。連打は 429
def test_bot_and_rate_limit(anon, shop):
    day = open_day()
    assert book(anon, shop, day, "10:00", website="http://spam.example").status_code == 400
    codes = [book(anon, shop, day + timedelta(days=0), f"{10 + i // 2}:{'00' if i % 2 == 0 else '30'}",
                  menu="spa").status_code for i in range(10)]
    assert codes.count(201) == 9          # 1 回目（ロボット）も数える
    assert book(anon, shop, day, "17:00", menu="spa").status_code == 429


# P13 CSRF：独自のヘッダーがない書き換えは 403
def test_csrf(client, shop):
    day = open_day()
    r = client.post("/api/public/bookings", json={"menu_ids": [shop["cut"].id], "start_at": f"{day}T10:00", **customer()})
    assert r.status_code == 403
    assert client.get("/api/public/shop").status_code == 200


# P14 メールが送れなくても予約は残り、記録に「送れなかった」が残る
def test_mail_failure_keeps_booking(anon, shop, db, monkeypatch):
    import dataclasses
    broken = dataclasses.replace(mailer.get_settings(), mail_backend="smtp", smtp_port=1)  # つながらない宛先
    monkeypatch.setattr(mailer, "get_settings", lambda: broken)
    r = book(anon, shop, open_day(), "10:00")
    assert r.status_code == 201
    log = db.scalar(select(MailLog))
    assert log is not None and not log.ok and log.error == "ConnectionRefusedError"


# P15 前日のお知らせ：明日の予約に、18 時を過ぎたら 1 回だけ送る。取り消しとメールなしは送らない
def test_reminders(anon, shop, db):
    day = open_day(4)
    book(anon, shop, day, "10:00", staff="a")
    c = book(anon, shop, day, "12:00", staff="a", email="c@example.com").json()
    anon.post(f"/api/public/bookings/{c['token']}/cancel")
    book(anon, shop, day + timedelta(days=1) if (day + timedelta(days=1)).weekday() != 1 else day + timedelta(days=2),
         "10:00", staff="a")
    mailer.OUTBOX.clear()
    eve = datetime.combine(day - timedelta(days=1), time(17, 59), JST)
    assert reminders.send_due_reminders(db, eve) == 0
    assert reminders.send_due_reminders(db, eve + timedelta(minutes=1)) == 1
    assert "明日" in mailer.OUTBOX[0]["Subject"] and "/booking/" in mailer.OUTBOX[0].get_content()
    assert reminders.send_due_reminders(db, eve + timedelta(hours=1)) == 0


# P16 想定外のエラーは受付番号だけ（内部の情報を出さない）
def test_unexpected_error(anon, shop, monkeypatch):
    from app.routers import public

    def boom(*a, **k):
        raise RuntimeError("SECRET postgresql://rsv:pass@db")
    monkeypatch.setattr(public.service, "shop", boom)
    r = anon.get("/api/public/shop")
    assert r.status_code == 500 and "受付番号" in r.json()["message"] and "SECRET" not in r.text
    assert r.headers["X-Content-Type-Options"] == "nosniff"
    monkeypatch.undo()
    ok = anon.get("/api/public/shop")
    assert ok.headers["X-Frame-Options"] == "DENY" and "frame-ancestors 'none'" in ok.headers["Content-Security-Policy"]
    assert ok.headers["Cache-Control"] == "no-store"
    assert HEADERS  # 使う


# P17 同時に 2 人が同じスタッフの同じ時間を予約しても、入るのは 1 件だけ（もう 1 人は 409）
def test_concurrent_booking(Session, shop):
    import threading

    from app import service
    from app.errors import Conflict
    from app.models import Menu

    day = open_day()
    start = at(day, time(11))
    results: list[str] = []
    barrier = threading.Barrier(2)

    def worker(i: int) -> None:
        with Session() as s:
            menu = s.get(Menu, shop["cut"].id)
            barrier.wait()
            try:
                service.create_booking(s, menus=service.MenuSet([menu]), staff_id=shop["a"].id, nominated=True, start=start,
                                       name=f"同時{i}", kana="", phone="090-0000-0000", email="", note="",
                                       source="web", actor="お客様")
                s.commit()
                results.append("ok")
            except Conflict:
                s.rollback()
                results.append("conflict")

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == ["conflict", "ok"]
    with Session() as s:
        assert s.scalar(select(func.count()).select_from(Booking)) == 1



# P18 メニューの複数選択：メインは 1 つ＋追加メニューはいくつでも。時間と料金は合計、内訳が残る
def test_multiple_menus(anon, shop, db):
    day = open_day()
    _, times = slots(anon, shop, day, menu="cut+spa+brow")       # 60＋30＋30＝120 分
    assert times[-1] == "17:00"
    r = book(anon, shop, day, "10:00", menu="spa+cut", staff="a")   # 並びはメイン → 追加にそろえる
    assert r.status_code == 201, r.text
    b = r.json()
    assert b["menu"]["name"] == "カット＋ヘッドスパ" and b["menu"]["price"] == 8800 and b["menu"]["duration_min"] == 90
    assert [i["name"] for i in b["items"]] == ["カット", "ヘッドスパ"]
    assert b["end_at"].startswith(f"{day}T11:30")
    assert "・ヘッドスパ（30分・3,300円）" in mailer.OUTBOX[-1].get_content()
    assert book(anon, shop, day, "13:00", menu="spa+brow", staff="a").status_code == 201   # 追加メニューだけでもよい
    r = book(anon, shop, day, "15:00", menu="cut+long")
    assert r.status_code == 422 and "一緒に選べません" in r.json()["message"]
    r = anon.post("/api/public/bookings", {"menu_ids": [shop["spa"].id, shop["spa"].id], "start_at": f"{day}T15:00",
                                           **customer()})
    assert r.status_code == 422 and "2 回" in r.json()["message"]
    r = anon.post("/api/public/bookings", {"menu_ids": [], "start_at": f"{day}T15:00", **customer()})
    assert r.status_code == 422
    # お客さんの変更でも、内訳と合計の時間はそのまま
    r = anon.put(f"/api/public/bookings/{b['token']}", {"staff_id": shop["a"].id, "start_at": f"{day}T16:00"})
    assert r.json()["menu"]["duration_min"] == 90 and len(r.json()["items"]) == 2
