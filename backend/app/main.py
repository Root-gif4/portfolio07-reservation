"""API の入口。作った画面（frontend をビルドした backend/static）も同じアドレスで返す。"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import uuid
from contextlib import asynccontextmanager
from logging.handlers import RotatingFileHandler
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__, reminders
from .config import ROOT, get_settings
from .db import get_session_factory
from .errors import AppError
from .routers import admin, auth, master, public

STATIC = Path(__file__).resolve().parents[1] / "static"
LOG_DIR = ROOT / "logs"

log = logging.getLogger("reservation")
if not log.handlers:
    LOG_DIR.mkdir(exist_ok=True)
    handler = RotatingFileHandler(LOG_DIR / "app.log", maxBytes=1_000_000, backupCount=5, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(handler)
    log.setLevel(logging.INFO)


@asynccontextmanager
async def lifespan(_: FastAPI):
    task = None
    if get_settings().reminder_loop:
        task = asyncio.create_task(reminders.loop(get_session_factory()))
    yield
    if task:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


app = FastAPI(title="予約受付システム API", version=__version__, lifespan=lifespan,
              docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json")
for r in (public, auth, admin, master):
    app.include_router(r.router)


def _base_headers(response) -> None:
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "same-origin")


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    _base_headers(response)
    if not request.url.path.startswith("/api/docs"):
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
            "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.exception_handler(AppError)
async def app_error(_: Request, exc: AppError):
    return JSONResponse({"message": exc.message, "field": exc.field}, status_code=exc.status_code)


FIELD_LABELS = {"name": "お名前", "kana": "ふりがな", "email": "メールアドレス", "phone": "電話番号", "note": "ご要望",
                "staff_memo": "お店のメモ", "menu_id": "メニュー", "menu_ids": "メニュー", "addon": "追加メニュー", "staff_id": "担当", "start_at": "日時",
                "end_at": "終わり", "password": "パスワード", "new_password": "新しいパスワード",
                "current_password": "今のパスワード", "description": "説明", "duration_min": "所要時間", "price": "料金",
                "sort_order": "並び順", "profile": "紹介", "role": "権限", "shop_name": "お店の名前", "address": "住所", "intro": "お店の紹介",
                "days_ahead": "何日先まで", "lead_minutes": "何分前まで", "cancel_hours": "変更・取り消しの期限",
                "reminder_hour": "お知らせの時刻", "day": "日付", "status": "状態", "version": "版"}


@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, exc: RequestValidationError):
    """入力の誤りを日本語で返す（どの項目かも返す）。"""
    errors = []
    for e in exc.errors():
        loc = [str(x) for x in e.get("loc", []) if x not in ("body", "query", "path")]
        field = loc[-1] if loc else ""
        t, ctx = e.get("type", ""), e.get("ctx") or {}
        if t == "string_too_long":
            msg = f"{ctx.get('max_length')} 文字以内にしてください"
        elif t in ("greater_than_equal", "less_than_equal", "multiple_of", "too_short", "too_long"):
            msg = "範囲外の値です"
        elif t in ("int_parsing", "int_type"):
            msg = "整数で入力してください"
        elif t in ("date_parsing", "date_from_datetime_parsing", "date_type", "datetime_parsing", "datetime_type",
                   "time_parsing", "datetime_from_date_parsing"):
            msg = "日付・時刻の形ではありません"
        elif t == "missing":
            msg = "入力してください"
        elif t == "extra_forbidden":
            msg = "使えない項目です"
        elif t in ("literal_error", "enum", "bool_parsing", "bool_type"):
            msg = "選べない値です"
        elif t == "value_error":
            msg = str(e.get("msg", "")).removeprefix("Value error, ")
        else:
            msg = "値が正しくありません"
        errors.append({"field": field, "message": f"{FIELD_LABELS.get(field, field)}：{msg}" if field else msg})
    first = errors[0]["message"] if errors else "入力が正しくありません"
    return JSONResponse({"message": first, "field": errors[0]["field"] if errors else None, "errors": errors},
                        status_code=422)


@app.exception_handler(StarletteHTTPException)
async def http_error(_: Request, exc: StarletteHTTPException):
    messages = {404: "見つかりません。", 405: "この操作はできません。"}
    return JSONResponse({"message": messages.get(exc.status_code, "エラーが起きました。")}, status_code=exc.status_code)


@app.exception_handler(Exception)
async def unexpected(request: Request, exc: Exception):
    """想定外のエラー：画面には受付番号だけ。詳しい内容はログへ。"""
    ticket = uuid.uuid4().hex[:8]
    log.exception("想定外のエラー（受付番号 %s）%s %s", ticket, request.method, request.url.path)
    response = JSONResponse({"message": f"想定外のエラーが起きました。何も保存していません。（受付番号 {ticket}）"},
                            status_code=500)
    _base_headers(response)   # この返事はミドルウェアを通らないため、ここでも付ける
    return response


@app.get("/api/health", include_in_schema=False)
def health():
    return {"status": "ok"}


# ---- 画面（ビルド済みの React）。/api 以外は index.html を返し、画面側のルーターに任せる
if (STATIC / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=STATIC / "assets"), name="assets")


@app.get("/{path:path}", include_in_schema=False)
def spa(path: str):
    if path.startswith("api/"):
        return JSONResponse({"message": "見つかりません。"}, status_code=404)
    candidate = (STATIC / path).resolve()
    if path and candidate.is_file() and STATIC.resolve() in candidate.parents:
        return FileResponse(candidate)
    index = STATIC / "index.html"
    if index.is_file():
        return FileResponse(index)
    return JSONResponse({"message": "画面がまだビルドされていません（使い方.md の手順を参照）。"}, status_code=404)
