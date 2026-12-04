# 予約受付システム

小さなお店の電話予約を、Web 予約に置きかえるアプリです（見本は架空の「サンプル美容室」）。
お客さんはスマホで空いている時間を見て予約・変更・取り消しができ、お店はカレンダーで予約を管理します。
同じスタッフの同じ時間に 2 件入らないことを、アプリと PostgreSQL の除外制約の両方で保証しています。

| 項目 | 内容 |
| --- | --- |
| 画面 | React 19・TypeScript・Vite（お客さん用と、お店の管理画面） |
| API | FastAPI・SQLAlchemy 2.1・Alembic |
| DB | PostgreSQL 17（Docker）、メールの受け取りは Mailpit（Docker） |
| テスト | pytest 32 件（API・権限・DB 制約・同時予約・メニューの組み合わせ・メール）＋ Vitest 21 件（画面） |

- 使い方・起動のしかた：[使い方.md](使い方.md)
- 作品の説明：[ポートフォリオ.md](ポートフォリオ.md)
- 設計書：[docs/](docs/)（要件定義・基本設計・DB 設計・API 設計・詳細設計・テスト仕様・セキュリティチェック）

## すぐ試す

Docker Desktop を起動し、[使い方.md](使い方.md) の「準備」を行ってから `start.bat` を開きます。

| 画面 | アドレス |
| --- | --- |
| お店の紹介ページ（ここから予約へ） | http://localhost:8110/ |
| お客さんの予約画面 | http://localhost:8110/reserve |
| お店の管理画面（お客さんの画面からはリンクしていない） | http://localhost:8110/admin（見本：owner@example.com） |
| お客さんあてのメールの受信箱（試すとき用の Mailpit） | http://localhost:8026 |

## テストの実行

```powershell
cd backend; .\.venv\Scripts\python.exe -m pytest
cd ..\frontend; npm.cmd test
```

見本データ・お客様の名前・電話番号・住所はすべて架空です。
