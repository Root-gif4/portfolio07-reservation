"""前日のお知らせメール。

明日の予約（予約済み・メールあり・まだ送っていない）に、決めた時刻（初めは 18 時）を過ぎたら送る。
アプリの中で 1 分ごとに確かめるほか、手で動かすこともできる：

    .venv\\Scripts\\python.exe -m app.reminders
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import mailer
from .models import Booking
from .security import now
from .service import shop
from .timeutil import as_jst, day_range, now_jst

log = logging.getLogger("reservation")


def send_due_reminders(db: Session, at: datetime | None = None) -> int:
    current = as_jst(at) if at else now_jst()
    settings = shop(db)
    if current.hour < settings.reminder_hour:
        return 0
    lo, hi = day_range(current.date() + timedelta(days=1))
    due = list(db.scalars(select(Booking).where(
        Booking.status == "booked", Booking.email != "", Booking.reminder_sent_at.is_(None),
        Booking.start_at >= lo, Booking.start_at < hi).order_by(Booking.start_at).with_for_update(skip_locked=True)))
    for b in due:
        mailer.send(db, b, "reminder")
        b.reminder_sent_at = now()   # 送れなかったときも 2 回目は送らない（記録は mail_logs に残る）
    db.commit()
    return len(due)


async def loop(session_factory, interval: int = 60) -> None:
    """アプリが動いている間、1 分ごとに確かめる。"""
    while True:
        try:
            await asyncio.to_thread(_run_once, session_factory)
        except Exception:  # 1 回失敗しても止めない（ログに残す）
            log.exception("前日のお知らせの送信で想定外のエラー")
        await asyncio.sleep(interval)


def _run_once(session_factory) -> int:
    with session_factory() as db:
        return send_due_reminders(db)


if __name__ == "__main__":
    from .db import get_session_factory
    n = _run_once(get_session_factory())
    print(f"前日のお知らせを {n} 件送りました。")
