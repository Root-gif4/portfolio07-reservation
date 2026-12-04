"""お客さんへのメール。開発中は Mailpit（このPCの中だけで受け取る見本のメールサーバー）に送る。

送れなかったときも予約は取り消さない（予約は確定してからメールを送る）。結果は mail_logs に残す。
"""

from __future__ import annotations

import logging
import smtplib
from email.message import EmailMessage
from email.utils import formataddr

from sqlalchemy.orm import Session

from .config import get_settings
from .models import Booking, MailLog
from .service import event, manage_url, shop
from .timeutil import as_jst, label

log = logging.getLogger("reservation")

# テスト用（MAIL_BACKEND=memory）：送らずにここへためる
OUTBOX: list[EmailMessage] = []

KINDS = {"confirm": "予約の受付", "change": "予約の変更", "cancel": "予約の取り消し", "reminder": "前日のお知らせ"}


def _yen(n: int) -> str:
    return f"{n:,}円"


def _body(db: Session, b: Booking, kind: str) -> tuple[str, str]:
    s = shop(db)
    head = {
        "confirm": ("ご予約を受け付けました", "ご予約ありがとうございます。次の内容で受け付けました。"),
        "change": ("ご予約を変更しました", "ご予約を次の内容に変更しました。"),
        "cancel": ("ご予約を取り消しました", "次のご予約を取り消しました。またのご利用をお待ちしております。"),
        "reminder": ("明日のご予約のお知らせ", "明日のご予約のお知らせです。お気をつけてお越しください。"),
    }[kind]
    staff = f"{b.staff.name}（{'ご指名' if b.nominated else '指名なし'}）"
    lines = [
        f"{b.customer_name} 様", "", head[1], "",
        f"予約番号　{b.number}",
        f"日時　　　{label(b.start_at)}〜{as_jst(b.end_at):%H:%M}",
        f"メニュー　{b.menu_name}",
        *([f"　　　　　・{i.name}（{i.duration_min}分・{_yen(i.price)}）" for i in b.items] if len(b.items) > 1 else []),
        f"担当　　　{staff}",
        f"料金　　　{_yen(b.price)}（税込）",
    ]
    if b.request_note:
        lines.append(f"ご要望　　{b.request_note}")
    if kind != "cancel":
        lines += ["", "■ 予約の確認・変更・取り消し",
                  f"{manage_url(b)}",
                  f"（ご予約の {s.cancel_hours} 時間前まで、このページから変更・取り消しができます。"
                  "それより後は、お電話でご連絡ください）"]
    lines += ["", "――", s.shop_name]
    if s.address:
        lines.append(s.address)
    if s.phone:
        lines.append(f"電話　{s.phone}")
    lines += ["", "※ このメールは送信専用です。ご返信いただいてもお返事できません。"]
    return f"【{s.shop_name}】{head[0]}（{b.number}）", "\n".join(lines)


def send(db: Session, b: Booking, kind: str) -> bool:
    """予約についてのメールを送り、記録と経過を残す（commit は呼び出し側）。メールがない予約は送らない。"""
    if not b.email:
        return False
    settings = get_settings()
    subject, body = _body(db, b, kind)
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = formataddr((shop(db).shop_name, settings.mail_from))
    msg["To"] = b.email
    msg.set_content(body)
    ok, error = True, ""
    try:
        if settings.mail_backend == "memory":
            OUTBOX.append(msg)
        else:
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=5) as smtp:
                smtp.send_message(msg)
    except (OSError, smtplib.SMTPException) as exc:
        ok, error = False, type(exc).__name__
        log.warning("メールを送れませんでした（予約 %s・%s）：%s", b.number, kind, exc)
    db.add(MailLog(booking_id=b.id, kind=kind, to_address=b.email, subject=subject[:200], ok=ok, error=error[:300]))
    event(db, b, "システム", f"メールを{'送りました' if ok else '送れませんでした'}（{KINDS[kind]}）")
    return ok
