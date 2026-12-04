"""お店の管理：ログイン・権限・予約の登録／変更・状態・設定・休み（UT-A01〜A12）。"""

from datetime import time, timedelta

from conftest import customer, open_day
from sqlalchemy import select

from app import mailer
from app.models import Booking, StaffSession
from app.timeutil import at


def shop_book(api, shop, day, hhmm, staff="a", **kw):
    body = {"menu_ids": [shop["cut"].id], "staff_id": shop[staff].id if staff else None, "nominated": True,
            "start_at": f"{day}T{hhmm}", **customer(), **kw}
    body.pop("website", None)
    return api.post("/api/admin/bookings", body)


# A01 ログイン：Cookie は HttpOnly、DB にはハッシュだけ。間違いが続くとロック。ログインしないスタッフは入れない
def test_login(anon, shop, db, login):
    r = anon.post("/api/auth/login", {"email": "owner@example.com", "password": "test-pass-123"})
    assert r.status_code == 200 and r.json()["is_owner"]
    cookie = r.headers["set-cookie"]
    assert "HttpOnly" in cookie and "samesite=lax" in cookie.lower()
    token = cookie.split("rsv_session=")[1].split(";")[0]
    assert db.scalar(select(StaffSession)).token_hash != token
    for _ in range(5):
        assert anon.post("/api/auth/login", {"email": "a@example.com", "password": "wrong-pass-1"}).status_code == 401
    r = anon.post("/api/auth/login", {"email": "a@example.com", "password": "test-pass-123"})
    assert r.status_code == 401 and "一時的に止めて" in r.json()["message"]


# A02 ログインしていないと 401、スタッフは店長だけの操作ができない（403）
def test_permissions(anon, shop, login):
    for url in ("/api/admin/today", "/api/admin/calendar?start=2026-12-01", "/api/admin/bookings",
                "/api/admin/menus", "/api/admin/settings"):
        assert anon.get(url).status_code == 401, url
    staff = login("a@example.com")
    assert staff.get("/api/admin/menus").status_code == 200
    assert staff.post("/api/admin/menus", {"name": "x", "duration_min": 30, "price": 1000}).status_code == 403
    assert staff.post("/api/admin/staff", {"name": "x"}).status_code == 403
    s = editable(staff.get("/api/admin/settings").json())
    assert staff.put("/api/admin/settings", s).status_code == 403
    assert staff.post("/api/admin/closed-days", {"day": str(open_day())}).status_code == 403


# A03 お店で登録：メールなしでもよい、受付の締め切りに関係なく今日でも入れられる、メールは選べる
def test_shop_booking(shop, login, db):
    api = login("a@example.com")
    day = open_day()
    r = shop_book(api, shop, day, "10:00", email="", send_mail=True)
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["source"] == "shop" and d["events"][0]["actor"] == "スタッフA" and mailer.OUTBOX == []
    r = shop_book(api, shop, day, "12:00", send_mail=False)
    assert r.status_code == 201 and mailer.OUTBOX == []
    r = shop_book(api, shop, day, "14:00")
    assert r.status_code == 201 and len(mailer.OUTBOX) == 1
    assert shop_book(api, shop, day, "10:30").status_code == 409   # お店でも二重予約はできない


# A04 予約の変更（日時・担当・メニュー・メモ）、楽観的ロック、経過が残る
def test_shop_update(shop, login):
    api = login("owner@example.com")
    day = open_day()
    b = shop_book(api, shop, day, "10:00").json()
    body = {"menu_ids": [shop["long"].id], "staff_id": shop["b"].id, "start_at": f"{day}T15:00", **customer(),
            "staff_memo": "カラー剤は前回と同じ", "version": b["version"]}
    r = api.put(f"/api/admin/bookings/{b['id']}", body)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["staff"]["name"] == "スタッフB" and d["menu"]["name"] == "カラー" and d["menu"]["duration_min"] == 120
    assert d["staff_memo"] == "カラー剤は前回と同じ"
    assert any("変更しました" in e["summary"] for e in d["events"])
    assert api.put(f"/api/admin/bookings/{b['id']}", body).status_code == 409   # 古い版


# A05 状態：来店・無断キャンセル・取り消し（メール）、取り消しを戻すとき時間が埋まっていれば 409
def test_status(shop, login, anon):
    api = login("a@example.com")
    day = open_day()
    b = shop_book(api, shop, day, "10:00").json()
    mailer.OUTBOX.clear()
    r = api.patch(f"/api/admin/bookings/{b['id']}/status", {"status": "canceled", "version": b["version"]})
    assert r.status_code == 200 and r.json()["status"] == "canceled" and len(mailer.OUTBOX) == 1
    shop_book(api, shop, day, "10:00")   # 空いた時間に別の予約
    v = r.json()["version"]
    r = api.patch(f"/api/admin/bookings/{b['id']}/status", {"status": "booked", "version": v})
    assert r.status_code == 409
    other = api.get("/api/admin/bookings").json()["items"][0]
    r = api.patch(f"/api/admin/bookings/{other['id']}/status", {"status": "visited", "version": other["version"]})
    assert r.json()["status_label"] == "来店済み"


# A06 一覧の検索（名前・ふりがな・電話・予約番号、% は文字として）と状態の絞り込み
def test_search(shop, login):
    api = login("a@example.com")
    day = open_day()
    shop_book(api, shop, day, "10:00", name="検索 花子", kana="けんさく はなこ", phone="080-1111-2222")
    shop_book(api, shop, day, "12:00", name="別の人", kana="べつ")
    for q in ("検索", "けんさく", "1111", "%"):
        items = api.get("/api/admin/bookings", params={"q": q}).json()["items"]
        assert ([i["customer_name"] for i in items] == ["検索 花子"]) if q != "%" else items == [], q
    assert api.get("/api/admin/bookings", params={"status": "canceled"}).json()["total"] == 0


# A07 カレンダー：日ごとの営業時間・休み・予約（取り消しは出さない）・スタッフの休み
def test_calendar(shop, login, db):
    api = login("owner@example.com")
    day = open_day()
    shop_book(api, shop, day, "10:00")
    tue = day + timedelta(days=(1 - day.weekday()) % 7)
    r = api.post("/api/admin/time-offs", {"staff_id": shop["b"].id, "start_at": f"{day}T13:00",
                                          "end_at": f"{day}T15:00", "note": "通院"})
    assert r.status_code == 201
    d = api.get("/api/admin/calendar", params={"start": str(min(day, tue)), "days": 7}).json()
    days = {x["date"]: x for x in d["days"]}
    assert days[str(tue)]["closed"] and days[str(day)]["open"] == "10:00"
    assert len(d["bookings"]) == 1 and d["time_offs"][0]["note"] == "通院"


# A08 スタッフの休み：予約がある時間は 409、スタッフは自分の分だけ
def test_time_off_rules(shop, login):
    staff = login("a@example.com")
    day = open_day()
    shop_book(staff, shop, day, "10:00")
    r = staff.post("/api/admin/time-offs", {"staff_id": shop["a"].id, "start_at": f"{day}T09:00",
                                            "end_at": f"{day}T12:00"})
    assert r.status_code == 409 and "1 件" in r.json()["message"]
    r = staff.post("/api/admin/time-offs", {"staff_id": shop["b"].id, "start_at": f"{day}T13:00",
                                            "end_at": f"{day}T14:00"})
    assert r.status_code == 403


def editable(s: dict) -> dict:
    """画面と同じく、送るのは変えられる項目だけ（曜日の表示名は送らない）。"""
    return {**s, "hours": [{k: v for k, v in h.items() if k != "label"} for h in s["hours"]]}


# A09 設定：営業時間を変えると空き時間が変わる。閉店は開店より後・30 分きざみ・楽観的ロック
def test_settings(shop, login, anon):
    api = login("owner@example.com")
    s = editable(api.get("/api/admin/settings").json())
    day = open_day()
    s["hours"][day.weekday()].update({"open_time": "12:00", "close_time": "15:00"})
    r = api.put("/api/admin/settings", s)
    assert r.status_code == 200, r.text
    times = anon.get("/api/public/availability", params={"menu_ids": [shop["cut"].id], "start": str(day), "days": 1}
                     ).json()["days"][0]["slots"]
    assert [t["time"] for t in times] == ["12:00", "12:30", "13:00", "13:30", "14:00"]
    assert api.put("/api/admin/settings", s).status_code == 409
    s = editable(r.json())
    s["hours"][0].update({"open_time": "15:00", "close_time": "12:00", "closed": False})
    assert api.put("/api/admin/settings", s).status_code == 400
    s["hours"][0].update({"open_time": "10:15", "close_time": "12:00"})
    assert "30 分きざみ" in api.put("/api/admin/settings", s).json()["message"]


# A10 臨時休業の追加・重複・削除
def test_closed_days(shop, login, anon):
    api = login("owner@example.com")
    day = open_day()
    assert api.post("/api/admin/closed-days", {"day": str(day), "note": "研修"}).status_code == 201
    assert api.post("/api/admin/closed-days", {"day": str(day)}).status_code == 409
    assert api.get("/api/admin/closed-days").json()[0]["note"] == "研修"
    assert api.delete(f"/api/admin/closed-days/{day}").status_code == 204


# A11 メニュー・スタッフ：追加・変更、所要時間は 30 分きざみ、自分の権限は外せない、ログインを切る
def test_menus_and_staff(shop, login):
    api = login("owner@example.com")
    assert api.post("/api/admin/menus", {"name": "トリートメント", "duration_min": 45, "price": 2200}).status_code == 422
    m = api.post("/api/admin/menus", {"name": "トリートメント", "duration_min": 30, "price": 2200}).json()
    assert api.put(f"/api/admin/menus/{m['id']}", {**{k: m[k] for k in ("name", "description", "duration_min",
                                                                       "price", "sort_order")},
                                                  "active": False, "version": m["version"]}).json()["active"] is False
    new = api.post("/api/admin/staff", {"name": "新人", "email": "new@example.com", "password": "new-pass-2026"})
    assert new.status_code == 201 and new.json()["can_login"]
    assert api.post("/api/admin/staff", {"name": "同じ", "email": "NEW@example.com"}).status_code == 409
    me = [s for s in api.get("/api/admin/staff").json() if s["email"] == "owner@example.com"][0]
    r = api.put(f"/api/admin/staff/{me['id']}", {**{k: me[k] for k in ("name", "profile", "bookable", "sort_order",
                                                                       "active", "email")},
                                                 "role": "staff", "version": me["version"]})
    assert r.status_code == 400
    # スタッフ A の権限を変えると、A のログインは切れる
    a_api = login("a@example.com")
    a = [s for s in api.get("/api/admin/staff").json() if s["email"] == "a@example.com"][0]
    api.put(f"/api/admin/staff/{a['id']}", {**{k: a[k] for k in ("name", "profile", "bookable", "sort_order",
                                                                 "active", "email")},
                                            "role": "owner", "version": a["version"]})
    assert a_api.get("/api/auth/me").status_code == 401


# A12 今日のようす：今日の予約（取り消しは除く）と件数
def test_today(shop, login, db):
    from app.timeutil import today_jst
    api = login("owner@example.com")
    t = today_jst()
    if t.weekday() == 1:   # 今日が定休日でも、お店の登録なら……営業時間外なので入れられない
        assert api.get("/api/admin/today").json()["hours"] == "定休日"
        return
    db.add(Booking(number="R100000", menu_id=shop["cut"].id, staff_id=shop["a"].id, menu_name="カット", price=5500,
                   start_at=at(t, time(10)), end_at=at(t, time(11)), customer_name="今日 さん", phone="090-0000-0000"))
    db.commit()
    d = api.get("/api/admin/today").json()
    assert d["counts"]["today"] == 1 and d["items"][0]["customer_name"] == "今日 さん"


# A13 電話で受けた変更：担当を「空いている人」にもできる、指名の有無を変えられる、一覧を担当で絞れる
def test_phone_change_and_staff_filter(shop, login):
    api = login("owner@example.com")
    day = open_day()
    b = shop_book(api, shop, day, "10:00", staff="a").json()
    shop_book(api, shop, day, "15:00", staff="b")
    body = {"menu_ids": [shop["cut"].id], "staff_id": None, "start_at": f"{day}T15:00", **customer(),
            "version": b["version"]}
    r = api.put(f"/api/admin/bookings/{b['id']}", body)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["staff"]["name"] != "スタッフB" and not d["nominated"]           # B は 15:00 が埋まっている
    body = {**body, "staff_id": d["staff"]["id"], "nominated": True, "version": d["version"]}
    d2 = api.put(f"/api/admin/bookings/{b['id']}", body).json()
    assert d2["nominated"] and any("指名をあり" in e["summary"] for e in d2["events"])
    names = {i["staff"]["name"] for i in api.get("/api/admin/bookings", params={"staff_id": shop["b"].id}).json()["items"]}
    assert names == {"スタッフB"}


# A14 お店の紹介：設定で書いた文が、お客さんの画面の情報に出る（改行も残る）
def test_shop_intro(shop, login, anon):
    api = login("owner@example.com")
    s = editable(api.get("/api/admin/settings").json())
    s["intro"] = "1 行目\n2 行目"
    assert api.put("/api/admin/settings", s).status_code == 200
    assert anon.get("/api/public/shop").json()["intro"] == "1 行目\n2 行目"
