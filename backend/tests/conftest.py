"""テストは PostgreSQL のテスト用 DB（rsv_test）を使い、テストごとに中身を空にする。メールは送らずにためる。"""

from __future__ import annotations

import os
import sys
from datetime import date, time, timedelta
from pathlib import Path

os.environ["MAIL_BACKEND"] = "memory"
os.environ["REMINDER_LOOP"] = "false"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

from app import mailer, ratelimit, security  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.db import get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Base, BusinessHours, Menu, ShopSettings, Staff  # noqa: E402
from app.timeutil import today_jst  # noqa: E402

PASSWORD = "test-pass-123"
HEADERS = {"X-Requested-With": "rsv-app"}
TABLES = "booking_events, mail_logs, bookings, time_offs, closed_days, staff_sessions, staff, menus, business_hours, shop_settings"


@pytest.fixture(scope="session")
def engine():
    url = get_settings().test_database_url
    if not url or not url.rstrip("/").endswith("_test"):
        pytest.exit("TEST_DATABASE_URL（名前が _test で終わる DB）を .env に設定してください。本番の DB では実行しません。")
    eng = create_engine(url)
    with eng.begin() as conn:
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS btree_gist"))
    Base.metadata.drop_all(eng)
    Base.metadata.create_all(eng)
    yield eng
    eng.dispose()


@pytest.fixture
def Session(engine):
    with engine.begin() as conn:
        conn.execute(text(f"TRUNCATE {TABLES} RESTART IDENTITY CASCADE"))
    mailer.OUTBOX.clear()
    ratelimit.reset()
    return sessionmaker(bind=engine, expire_on_commit=False)


@pytest.fixture
def db(Session):
    s = Session()
    yield s
    s.close()


@pytest.fixture
def shop(db):
    """月〜日 10:00〜19:00、火曜は定休日。スタッフ 3 人（店長・スタッフ・ログインしない人）、メニュー 3 つ。"""
    db.add(ShopSettings(id=1, shop_name="テスト美容室", phone="03-0000-0000", days_ahead=30, lead_minutes=60,
                        cancel_hours=24, reminder_hour=18))
    for wd in range(7):
        db.add(BusinessHours(weekday=wd, closed=wd == 1, open_time=time(10), close_time=time(19)))
    pw = security.hash_password(PASSWORD)
    owner = Staff(name="店長", email="owner@example.com", role="owner", password_hash=pw, sort_order=0)
    a = Staff(name="スタッフA", email="a@example.com", role="staff", password_hash=pw, sort_order=1)
    b = Staff(name="スタッフB", sort_order=2)
    cut = Menu(name="カット", duration_min=60, price=5500, sort_order=0)
    spa = Menu(name="ヘッドスパ", duration_min=30, price=3300, sort_order=1, addon=True)
    brow = Menu(name="眉カット", duration_min=30, price=1100, sort_order=3, addon=True)
    long = Menu(name="カラー", duration_min=120, price=11000, sort_order=2)
    db.add_all([owner, a, b, cut, spa, long, brow])
    db.commit()
    return {"owner": owner, "a": a, "b": b, "cut": cut, "spa": spa, "long": long, "brow": brow}


def open_day(min_days: int = 3) -> date:
    """今日から min_days 日以上先の、定休日（火曜）でない日。"""
    d = today_jst() + timedelta(days=min_days)
    while d.weekday() == 1:
        d += timedelta(days=1)
    return d


class Api:
    def __init__(self, client: TestClient):
        self.c = client

    def get(self, url, **kw):
        return self.c.get(url, **kw)

    def post(self, url, json=None, **kw):
        return self.c.post(url, json=json if json is not None else {}, headers=HEADERS, **kw)

    def put(self, url, json=None, **kw):
        return self.c.put(url, json=json, headers=HEADERS, **kw)

    def patch(self, url, json=None, **kw):
        return self.c.patch(url, json=json, headers=HEADERS, **kw)

    def delete(self, url, **kw):
        return self.c.delete(url, headers=HEADERS, **kw)


@pytest.fixture
def client(Session):
    def _get_db():
        s = Session()
        try:
            yield s
        except Exception:
            s.rollback()
            raise
        finally:
            s.close()
    app.dependency_overrides[get_db] = _get_db
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()


@pytest.fixture
def anon(client):
    return Api(client)


@pytest.fixture
def login(Session):
    def _get_db():
        s = Session()
        try:
            yield s
        except Exception:
            s.rollback()
            raise
        finally:
            s.close()

    def _login(email: str) -> Api:
        app.dependency_overrides[get_db] = _get_db
        api = Api(TestClient(app, raise_server_exceptions=False))
        r = api.post("/api/auth/login", {"email": email, "password": PASSWORD})
        assert r.status_code == 200, r.text
        return api
    yield _login
    app.dependency_overrides.clear()


def customer(**kw) -> dict:
    return {"name": "見本 花子", "kana": "みほん はなこ", "phone": "090-1234-5678", "email": "hanako@example.com",
            "note": "", **kw}
