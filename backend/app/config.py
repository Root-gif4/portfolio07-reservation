"""設定。環境変数、なければリポジトリ直下の .env から読む（.env は Git に入れない）。"""

from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _load_dotenv(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


@dataclass(frozen=True)
class Settings:
    database_url: str
    test_database_url: str
    cookie_secure: bool
    # メール：smtp（開発中は Mailpit に送る）か memory（テスト用。送らずに覚えておく）
    mail_backend: str
    smtp_host: str
    smtp_port: int
    mail_from: str
    # メールに書くリンクの頭（お客さんがブラウザで開くアドレス）
    public_base_url: str
    # 前日のお知らせを、アプリの中で 1 分ごとに確かめて送るか
    reminder_loop: bool
    # お客さんの確認用リンクの署名に使う秘密の文字列（.env にランダムに作る）
    app_secret: str
    session_hours: int = 12
    max_failed_logins: int = 5
    lock_minutes: int = 15
    cookie_name: str = "rsv_session"
    csrf_header: str = "X-Requested-With"
    csrf_value: str = "rsv-app"


@lru_cache
def get_settings() -> Settings:
    env = {**_load_dotenv(ROOT / ".env"), **os.environ}
    url = env.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL が設定されていません。.env.example をコピーして .env を作ってください。")
    return Settings(
        database_url=url,
        test_database_url=env.get("TEST_DATABASE_URL", ""),
        cookie_secure=env.get("COOKIE_SECURE", "false").lower() == "true",
        mail_backend=env.get("MAIL_BACKEND", "smtp"),
        smtp_host=env.get("SMTP_HOST", "127.0.0.1"),
        smtp_port=int(env.get("SMTP_PORT", "1026")),
        mail_from=env.get("MAIL_FROM", "reserve@example.com"),
        public_base_url=env.get("PUBLIC_BASE_URL", "http://localhost:8110").rstrip("/"),
        reminder_loop=env.get("REMINDER_LOOP", "true").lower() == "true",
        app_secret=_secret(env.get("APP_SECRET", "")),
    )


def _secret(value: str) -> str:
    if len(value) < 32:
        raise RuntimeError("APP_SECRET（32 文字以上のランダムな文字列）を .env に書いてください。")
    return value
