"""見本データ（すべて架空）。空の DB のときだけ入れる。

    .venv\\Scripts\\python.exe -m app.seed

見本のログイン（パスワードは同じ。本番で使う前に必ず変える）：
    owner@example.com（店長）／staff1@example.com・staff2@example.com（スタッフ）
"""

from __future__ import annotations

import random
import sys
from datetime import time, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import security
from .db import get_session_factory
from .models import Booking, BookingEvent, BookingItem, BusinessHours, ClosedDay, Menu, ShopSettings, Staff
from .service import _new_number
from .timeutil import at, today_jst

DEMO_PASSWORD = "demo-pass-2026"

# 見本のお店の紹介（架空。実際のお店では店長が設定の画面で書き換える）
INTRO = ("カット・カラー・パーマの、スタッフ 3 人の小さな美容室です。\n"
         "お一人ずつ、なりたい髪型とふだんのお手入れを伺ってから仕上げます。\n"
         "前髪カット・眉カット・ヘッドスパは、ほかのメニューと一緒にも、それだけでもご予約いただけます。")

STAFF = [("山本 さくら", "店長。カットとカラーが得意です。", "owner@example.com", "owner"),
         ("中村 ひかる", "パーマとヘアセットが得意です。", "staff1@example.com", "staff"),
         ("小林 あおい", "白髪ぼかし・ヘッドスパが得意です。", "staff2@example.com", "staff")]

# （名前, 説明, 分, 円（税込）, 追加メニュー）
MENUS = [("カット", "シャンプー・ブロー込み\n長さのご相談は当日どうぞ", 60, 5500, False),
         ("カット＋カラー", "根元から毛先まで\n白髪ぼかしもできます", 120, 11000, False),
         ("カラー（リタッチ）", "伸びた根元だけを染めます", 90, 7700, False), ("パーマ＋カット", "", 150, 13200, False),
         ("ヘッドスパ", "頭皮をほぐすコース", 30, 3300, True), ("前髪カット", "", 30, 1100, True),
         ("眉カット", "眉の形を整えます", 30, 1100, True)]

CUSTOMERS = [("見本 花子", "みほん はなこ"), ("試験 太郎", "しけん たろう"), ("例示 ゆき", "れいじ ゆき"),
             ("仮名 みどり", "かめい みどり"), ("見本 次郎", "みほん じろう"), ("架空 さら", "かくう さら"),
             ("試作 けん", "しさく けん"), ("例題 まい", "れいだい まい")]


def seed(db: Session, rng_seed: int = 20261204) -> dict:
    if db.scalar(select(func.count()).select_from(Staff)):
        raise SystemExit("データがもう入っているため、見本データは入れられません（空の DB のときだけ使えます）。")
    rng = random.Random(rng_seed)
    pw = security.hash_password(DEMO_PASSWORD)
    db.add(ShopSettings(id=1, shop_name="サンプル美容室", phone="03-0000-0000", address="東京都見本区サンプル町 1-2-3",
                        intro=INTRO,
                        days_ahead=60, lead_minutes=60, cancel_hours=24, reminder_hour=18))
    for wd in range(7):   # 火曜（1）が定休日、土日は 9:00 から
        db.add(BusinessHours(weekday=wd, closed=wd == 1, open_time=time(9 if wd >= 5 else 10, 0),
                             close_time=time(19, 0)))
    staff = [Staff(name=n, profile=p, email=e, role=r, password_hash=pw, sort_order=i)
             for i, (n, p, e, r) in enumerate(STAFF)]
    db.add_all(staff)
    menus = [Menu(name=n, description=d, duration_min=m, price=p, addon=a, sort_order=i)
             for i, (n, d, m, p, a) in enumerate(MENUS)]
    db.add_all(menus)
    db.flush()
    today = today_jst()
    # 年末年始の臨時休業（見本）
    for d in (today.replace(month=12, day=31), today.replace(month=12, day=31) + timedelta(days=1)):
        if d >= today:
            db.add(ClosedDay(day=d, note="年末年始"))
    db.flush()

    # 今日から 2 週間の予約（重ならないように、スタッフごとに空いている時間へ入れる）
    count = 0
    for offset in range(-3, 14):
        day = today + timedelta(days=offset)
        h = db.get(BusinessHours, day.weekday())
        if h.closed or db.get(ClosedDay, day):
            continue
        for s in staff:
            t = at(day, h.open_time)
            close = at(day, h.close_time)
            while True:
                t += timedelta(minutes=rng.choice([0, 30, 60, 90]))
                main = rng.choice([m for m in menus if not m.addon])
                chosen = [main] + ([rng.choice([m for m in menus if m.addon])] if rng.random() < 0.3 else [])
                end = t + timedelta(minutes=sum(m.duration_min for m in chosen))
                if end > close or rng.random() < 0.25:
                    break
                name, kana = rng.choice(CUSTOMERS)
                status = "booked"
                if offset < 0 or (offset == 0 and end.hour < 12):
                    status = "visited" if rng.random() < 0.9 else "no_show"
                b = Booking(number=_new_number(db), menu_id=main.id, staff_id=s.id, nominated=rng.random() < 0.6,
                            menu_name="＋".join(m.name for m in chosen), price=sum(m.price for m in chosen),
                            start_at=t, end_at=end, status=status,
                            source=rng.choice(["web", "web", "shop"]), customer_name=name, customer_kana=kana,
                            phone=f"090-0000-{rng.randint(1000, 9999)}", email=f"guest{rng.randint(1, 99)}@example.com")
                b.items = [BookingItem(menu_id=m.id, name=m.name, price=m.price, duration_min=m.duration_min, sort=i)
                           for i, m in enumerate(chosen)]
                db.add(b)
                db.flush()
                db.add(BookingEvent(booking_id=b.id, actor="お客様" if b.source == "web" else s.name,
                                    summary="予約を受け付けました（見本データ）"))
                count += 1
                t = end
    db.commit()
    return {"スタッフ": len(staff), "メニュー": len(menus), "予約": count}


def main() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
    with get_session_factory()() as db:
        stats = seed(db)
    print("見本データを入れました：" + "・".join(f"{k} {v}" for k, v in stats.items()))
    print(f"ログイン：owner@example.com など／パスワード：{DEMO_PASSWORD}（見本用。本番で使う前に変えてください）")


if __name__ == "__main__":
    main()
