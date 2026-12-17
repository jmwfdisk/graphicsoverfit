-- api/migrate-2026-12-members.sql — 이미 만들어진 DB의 orders 에 회원·할인 열을 추가한다. **한 번만** 실행 (다시 실행하면 duplicate column 오류).
-- 적용: wrangler d1 execute gof-shop --local  --file=migrate-2026-12-members.sql
--       wrangler d1 execute gof-shop --remote --file=migrate-2026-12-members.sql
-- 새 테이블(members 등)은 schema.sql 로 만든다. 새로 만드는 DB는 이 파일이 필요 없다.
ALTER TABLE orders ADD COLUMN member_id INTEGER;
ALTER TABLE orders ADD COLUMN discount_json TEXT;
ALTER TABLE orders ADD COLUMN points_earned INTEGER NOT NULL DEFAULT 0;
