# 04 API 設計書

すべて JSON。機械で読める詳細は `docs/openapi.json`（起動中は http://localhost:8110/api/docs）。

## 1. 共通

- 書き換え（POST・PUT・PATCH・DELETE）には `X-Requested-With: rsv-app` が必要（ないと 403）
- お店の API はログインの Cookie（`rsv_session`、HttpOnly・SameSite=Lax）が必要（ないと 401）
- エラーは `{"message": "日本語の説明", "field": "項目名 or null", "errors": [...]}`。入力の誤りは 422、時間が埋まっている・古い版は 409、回数制限は 429
- 日時は日本時間の `2026-12-10T10:00`（時差なしは日本時間として読む）。返事は `+09:00` 付き

## 2. お客さん（ログインなし）

| メソッド | パス | 内容 |
| --- | --- | --- |
| GET | /api/public/shop | お店の情報（`intro`＝紹介）・営業時間・臨時休業・公開メニュー（`addon`＝追加メニュー）・予約を受けるスタッフ |
| GET | /api/public/availability | `menu_ids`（複数可）・`start`（日付）・`staff_id`（省くと指名なし）・`days`（1〜14）。日ごとの `reason`（予約できない理由）と `slots`（開始の時刻） |
| POST | /api/public/bookings | 予約。`menu_ids`（メイン 1 つまで＋追加メニュー。1〜8 個）・`staff_id`・`start_at`・`name`・`kana`・`phone`・`email`・`note`・`website`（ロボット対策の空欄）。返事に `token`（確認用リンクの文字列）。1 時間に 10 回まで |
| GET | /api/public/bookings/{token} | 予約の内容と `can_modify`・`deadline` |
| PUT | /api/public/bookings/{token} | 日時（と担当）の変更 `{start_at, staff_id}` |
| POST | /api/public/bookings/{token}/cancel | 取り消し |

`token` は「予約番号.署名」。署名が合わないものは 404。

## 3. お店（ログイン）

| メソッド | パス | 権限 | 内容 |
| --- | --- | --- | --- |
| POST | /api/auth/login・/api/auth/logout | — | ログイン・ログアウト |
| GET | /api/auth/me | スタッフ | 自分の情報（`is_owner`） |
| POST | /api/auth/password | スタッフ | パスワード変更（ほかの端末のログインは切れる） |
| GET | /api/admin/today | スタッフ | 今日の予約・件数（今日・明日・今週）・送れなかったメールの数 |
| GET | /api/admin/calendar | スタッフ | `start`・`days`・`staff_id`。日ごとの営業時間、予約（取り消しを除く）、休み |
| GET | /api/admin/availability | スタッフ | お店用の空き時間（受付の締め切りなし、`exclude_booking_id` で変更中の予約を除く） |
| GET | /api/admin/bookings | スタッフ | 一覧。`q`・`status`（複数可）・`date_from`/`date_to`・`staff_id`・`page`・`per_page` |
| GET | /api/admin/bookings/{id} | スタッフ | 詳細・経過・送ったメール |
| POST | /api/admin/bookings | スタッフ | お店で登録（メール任意・`send_mail`） |
| PUT | /api/admin/bookings/{id} | スタッフ | 変更（`version` 必須）。`staff_id` を null にすると空いている人、`nominated` で指名の有無。カレンダーのドラッグもこれを使う |
| PATCH | /api/admin/bookings/{id}/status | スタッフ | 来店・無断キャンセル・取り消し・予約済みに戻す（`version` 必須） |
| GET | /api/admin/mails | スタッフ | 送ったメールの記録（`failed_only`） |
| GET・POST・DELETE | /api/admin/time-offs | スタッフ（自分の分）・店長 | スタッフの休み |
| GET | /api/admin/menus・/staff・/settings・/closed-days | スタッフ | 見る |
| POST・PUT | /api/admin/menus・/staff | 店長 | 追加・変更（`version` 必須） |
| PUT | /api/admin/settings | 店長 | お店の情報・予約の決まり・7 曜日の営業時間 |
| POST・DELETE | /api/admin/closed-days | 店長 | 臨時休業 |

## 4. メニューの組み合わせ

- `menu_ids` の決まり：同じものは 2 回選べない（422）、追加メニューでないものは 1 つまで（422「一緒に選べません」）、合計 8 時間まで
- 返事の `menu` は合計（`name` は「カット＋ヘッドスパ」、`price`・`duration_min` は合計）、`items` に 1 つずつの名前・料金・時間
