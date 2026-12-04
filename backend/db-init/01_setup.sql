-- 二重予約を防ぐ除外制約（スタッフ × 時間の重なり）に使う拡張と、テスト用の DB
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE DATABASE rsv_test;
\connect rsv_test
CREATE EXTENSION IF NOT EXISTS btree_gist;
