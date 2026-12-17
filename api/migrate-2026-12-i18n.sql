-- 상품에 영문 · 일본어 번역 열 추가. 이미 있는 DB 에 한 번만 실행한다 (ALTER TABLE 은 다시 실행하면 오류).
--   npx wrangler d1 execute gof-shop --remote --file=migrate-2026-12-i18n.sql
-- 그다음 기본 상품의 번역 : npx wrangler d1 execute gof-shop --remote --file=seed-products-i18n.sql
ALTER TABLE products ADD COLUMN i18n_json TEXT NOT NULL DEFAULT '{}';
