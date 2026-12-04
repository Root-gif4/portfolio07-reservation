"""日本時間の扱い。DB には時差つき（UTC）で保存し、営業時間・日付は日本時間で考える。"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone

JST = timezone(timedelta(hours=9), "JST")
WEEKDAYS = ("月", "火", "水", "木", "金", "土", "日")


def now_jst() -> datetime:
    return datetime.now(JST)


def today_jst() -> date:
    return now_jst().date()


def as_jst(dt: datetime) -> datetime:
    """時差のない日時は日本時間として読む（画面からは「2026-12-10T10:00」で届く）。"""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=JST)
    return dt.astimezone(JST)


def at(day: date, t: time) -> datetime:
    return datetime.combine(day, t, JST)


def day_range(day: date) -> tuple[datetime, datetime]:
    start = at(day, time(0, 0))
    return start, start + timedelta(days=1)


def label(dt: datetime) -> str:
    """「12月10日（水）10:00」"""
    d = as_jst(dt)
    return f"{d.month}月{d.day}日（{WEEKDAYS[d.weekday()]}）{d:%H:%M}"
