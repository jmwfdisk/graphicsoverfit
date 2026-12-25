-- 회원 이메일이 로그인 제공자가 확인해 준 것인지 표시하는 열. 한 번만 실행 (ALTER TABLE 은 다시 실행하면 오류).
--   npx wrangler d1 execute gof-shop --remote --file=migrate-2026-12-email-verified.sql   (로컬은 --local)
-- 기존 회원은 0 으로 시작하고, 다음 로그인 때 제공자의 이메일과 같으면 1 로 바뀐다.
ALTER TABLE members ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
