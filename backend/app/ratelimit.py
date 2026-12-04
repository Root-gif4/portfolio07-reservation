"""お客さん向けの API の回数制限（同じ接続元からの連打・いたずらを防ぐ）。

1 台のサーバーで動かす前提なので、メモリに覚える（再起動で数え直し）。
"""

from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from .errors import AppError

_lock = threading.Lock()
_hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)

LIMITS = {
    "book": (10, 3600),      # 予約の作成：1 時間に 10 回
    "manage": (60, 600),     # 予約の確認・変更・取り消し：10 分に 60 回
}


def hit(kind: str, ip: str) -> None:
    limit, window = LIMITS[kind]
    now = time.monotonic()
    with _lock:
        q = _hits[(kind, ip)]
        while q and q[0] <= now - window:
            q.popleft()
        if len(q) >= limit:
            raise AppError("短い時間に何度も送られたため、受付を一時的に止めています。しばらくしてからお試しください。", 429)
        q.append(now)


def reset() -> None:
    with _lock:
        _hits.clear()
