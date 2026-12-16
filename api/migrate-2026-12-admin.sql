-- api/migrate-2026-12-admin.sql — 이미 만들어진 DB의 orders 에 발송·메모 열을 추가한다. **한 번만** 실행 (다시 실행하면 duplicate column 오류).
-- 적용: wrangler d1 execute gof-shop --local  --file=migrate-2026-12-admin.sql
--       wrangler d1 execute gof-shop --remote --file=migrate-2026-12-admin.sql
-- 새로 만드는 DB는 schema.sql 에 이미 들어 있으므로 필요 없다.
ALTER TABLE orders ADD COLUMN carrier TEXT;
ALTER TABLE orders ADD COLUMN tracking_no TEXT;
ALTER TABLE orders ADD COLUMN shipped_at TEXT;
ALTER TABLE orders ADD COLUMN admin_memo TEXT;
