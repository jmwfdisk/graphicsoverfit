-- api/schema.sql — Cloudflare D1
-- 적용: wrangler d1 execute gof-shop --local --file=schema.sql   (로컬)
--       wrangler d1 execute gof-shop --remote --file=schema.sql  (배포)

CREATE TABLE IF NOT EXISTS orders (
  order_id      TEXT PRIMARY KEY,          -- GOF-YYMMDD-XXXXXX (토스 orderId 규칙: 6~64자, 영문·숫자·-_=)
  status        TEXT NOT NULL,             -- READY | PAID | WAITING_DEPOSIT | SHIPPED | CANCELED | FAILED
  amount        INTEGER NOT NULL,          -- 서버가 계산한 총액 (배송비 0)
  order_name    TEXT NOT NULL,
  items_json    TEXT NOT NULL,             -- [{id,name,color,size,qty,unitPrice}]
  buyer_json    TEXT NOT NULL,             -- {name,phone,email}
  shipping_json TEXT NOT NULL,             -- {zip,addr1,addr2,memo}
  payment_key   TEXT,
  method        TEXT,                      -- 카드 | 간편결제 | 계좌이체 | 가상계좌 ...
  approved_at   TEXT,
  payment_json  TEXT,                      -- 토스 승인 응답 원문 (디버그·환불용)
  carrier       TEXT,                      -- 택배사 (발송 처리 시)
  tracking_no   TEXT,                      -- 송장 번호
  shipped_at    TEXT,                      -- 발송 처리 시각
  admin_memo    TEXT,                      -- 관리자 메모 (고객에게 안 보임)
  member_id     INTEGER,                   -- 회원 주문이면 members.id (비회원은 NULL)
  discount_json TEXT,                      -- 회원 할인 {subtotal,memberCouponId,couponName,couponDiscount,pointsUsed,released}. amount 는 할인 뒤 실제 결제 금액
  points_earned INTEGER NOT NULL DEFAULT 0, -- 이 주문으로 쌓인 적립금 (전액 취소 시 회수)
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);

CREATE TABLE IF NOT EXISTS returns (
  return_id     TEXT PRIMARY KEY,          -- RT-YYMMDD-XXXX
  order_id      TEXT NOT NULL REFERENCES orders(order_id),
  type          TEXT NOT NULL,             -- RETURN | EXCHANGE
  reason        TEXT NOT NULL,             -- CHANGE_OF_MIND | DEFECT | WRONG_ITEM
  items_json    TEXT NOT NULL,             -- [{id,color,size,qty,exchangeSize?}]
  detail        TEXT,
  refund_account_json TEXT,                -- {bank,number,holder} — 가상계좌·계좌이체 결제 시만
  status        TEXT NOT NULL,             -- RECEIVED | APPROVED | REFUNDED | REJECTED | EXCHANGED
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_returns_order ON returns(order_id);

-- 틀린 횟수 카운터 (5회 → 10분 차단). ip 열이 키 : IP / "order:주문번호" (주문 조회) / "admin:이메일" (관리자 로그인)
CREATE TABLE IF NOT EXISTS lookup_attempts (
  ip            TEXT PRIMARY KEY,
  fails         INTEGER NOT NULL DEFAULT 0,
  blocked_until TEXT,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 요청 제한 카운터 (key = 용도:IP, 10분 고정 창)
CREATE TABLE IF NOT EXISTS rate_limits (
  key           TEXT PRIMARY KEY,
  count         INTEGER NOT NULL DEFAULT 0,
  window_start  TEXT NOT NULL
);

-- 상품 (스토어 화면과 주문 금액 계산의 단일 원본. 관리자 페이지에서 편집)
CREATE TABLE IF NOT EXISTS products (
  id            TEXT PRIMARY KEY,          -- 'essential-logo-tee' (Shop.html?p= 주소에 쓰이므로 만든 뒤 바꾸지 않는다)
  name          TEXT NOT NULL,
  subtitle      TEXT NOT NULL DEFAULT '',
  price         INTEGER NOT NULL,
  category      TEXT NOT NULL DEFAULT 'basic',   -- basic | artwork
  badge         TEXT NOT NULL DEFAULT '',        -- '' | NEW | LIMITED
  material      TEXT NOT NULL DEFAULT '',
  sizes_json    TEXT NOT NULL,             -- ["S","M","L"]
  colors_json   TEXT NOT NULL,             -- {"화이트": ["Shop/image/a.png", "/img/ID", …]}  (사이트 기준 경로 또는 업로드 이미지)
  card_front    TEXT NOT NULL DEFAULT '',  -- 카드 대표 사진
  card_back     TEXT NOT NULL DEFAULT '',  -- 카드에 마우스를 올렸을 때 사진
  sold_out_json TEXT NOT NULL DEFAULT '{}',-- {"화이트": ["L"]}
  desc_json     TEXT NOT NULL DEFAULT '{}',-- {"*": "한 줄에 한 항목"} 또는 색상별 {"블랙": "…"}
  size_chart    TEXT NOT NULL DEFAULT '',  -- '' | sp | youth
  detail_json   TEXT NOT NULL DEFAULT '{}',-- {"ko": "경로", "en": …} 상세 이미지
  i18n_json     TEXT NOT NULL DEFAULT '{}',-- {"en": {"subtitle", "material", "desc"}, "ja": {…}} 영문 · 일본어 페이지용 번역 (비면 한국어 값)
  musinsa_no    TEXT NOT NULL DEFAULT '',
  limited_until TEXT NOT NULL DEFAULT '',  -- 'YYYY-MM-DD' (한국 시간 그날 자정까지 판매). 비면 계속 판매
  status        TEXT NOT NULL DEFAULT 'ACTIVE',  -- ACTIVE | HIDDEN
  sort          INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT
);

-- 업로드한 상품 사진 (GET /img/:id 로 서빙)
CREATE TABLE IF NOT EXISTS images (
  id            TEXT PRIMARY KEY,
  mime          TEXT NOT NULL,
  bytes         BLOB NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 스토어 설정 (notice : 스토어 제목 아래 안내, featured : 메인 화면 제품 칸의 상품 id 배열)
CREATE TABLE IF NOT EXISTS settings (
  key           TEXT PRIMARY KEY,
  value         TEXT NOT NULL
);

-- 관리자 계정 · 로그인 세션 · 변경 기록
CREATE TABLE IF NOT EXISTS admins (
  email         TEXT PRIMARY KEY,
  name          TEXT NOT NULL DEFAULT '',
  pw_hash       TEXT NOT NULL,             -- pbkdf2-sha256$반복수$salt(b64)$hash(b64)
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash    TEXT PRIMARY KEY,          -- 쿠키 값의 SHA-256 (원문은 저장하지 않음)
  email         TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS admin_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  at            TEXT NOT NULL DEFAULT (datetime('now')),
  email         TEXT NOT NULL,
  action        TEXT NOT NULL,             -- order.ship | order.cancel | product.save | …
  target        TEXT NOT NULL DEFAULT '',
  detail        TEXT NOT NULL DEFAULT ''
);

-- ===== 회원 (카카오 · 구글 로그인, 비밀번호 없음) =====
CREATE TABLE IF NOT EXISTS members (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kakao_id      TEXT UNIQUE,               -- 카카오 회원번호. 탈퇴하면 NULL
  google_id     TEXT UNIQUE,               -- 구글 계정 번호(sub). 탈퇴하면 NULL
  name          TEXT NOT NULL,
  phone         TEXT NOT NULL DEFAULT '',
  email         TEXT NOT NULL DEFAULT '',
  email_verified INTEGER NOT NULL DEFAULT 0, -- 1 = 카카오 · 구글이 본인 것으로 확인해 준 이메일 (같은 이메일의 다른 로그인 수단을 이 계정에 붙여도 되는지)
  zip           TEXT NOT NULL DEFAULT '',
  addr1         TEXT NOT NULL DEFAULT '',
  addr2         TEXT NOT NULL DEFAULT '',
  marketing     INTEGER NOT NULL DEFAULT 0, -- 광고성 정보 수신 동의 (메일)
  marketing_at  TEXT,                      -- 동의·철회한 시각
  unsub_token   TEXT NOT NULL,             -- 메일의 수신 거부 링크용
  points        INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'ACTIVE', -- ACTIVE | WITHDRAWN
  admin_memo    TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT,
  withdrawn_at  TEXT
);

CREATE TABLE IF NOT EXISTS member_sessions (
  token_hash    TEXT PRIMARY KEY,          -- 로그인 토큰의 SHA-256 (토큰 원문은 브라우저에만)
  member_id     INTEGER NOT NULL,
  expires_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_member_sessions_member ON member_sessions(member_id);

-- 잠깐 쓰고 버리는 값 : 카카오 로그인 왕복 확인(state), 가입 대기표(join), 로그인 결과 교환권(login)
CREATE TABLE IF NOT EXISTS auth_tickets (
  token_hash    TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,             -- state | join | login
  payload       TEXT NOT NULL DEFAULT '{}',
  expires_at    TEXT NOT NULL
);

-- 쿠폰 종류 (관리자가 만든다)
CREATE TABLE IF NOT EXISTS coupons (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL,             -- AMOUNT(원) | PERCENT(%)
  value         INTEGER NOT NULL,
  min_order     INTEGER NOT NULL DEFAULT 0, -- 상품 합계가 이 금액 이상일 때 사용
  max_discount  INTEGER NOT NULL DEFAULT 0, -- PERCENT 의 할인 상한 (0 = 없음)
  valid_days    INTEGER NOT NULL DEFAULT 0, -- 발급 후 사용 기한(일). 0 = 기한 없음
  code          TEXT UNIQUE,               -- 회원이 직접 등록하는 쿠폰 코드 (없으면 NULL)
  status        TEXT NOT NULL DEFAULT 'ACTIVE', -- ACTIVE | OFF (OFF 면 새로 발급·등록 안 됨, 이미 받은 것은 사용 가능)
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 회원이 가진 쿠폰
CREATE TABLE IF NOT EXISTS member_coupons (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id     INTEGER NOT NULL,
  coupon_id     INTEGER NOT NULL,
  issued_at     TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at    TEXT,                      -- 'YYYY-MM-DD' (한국 날짜, 그날까지 사용). NULL = 기한 없음
  used_order_id TEXT,                      -- 이 주문에 쓰임(결제 전 잡아 둔 것 포함). NULL = 안 씀
  used_at       TEXT
);
CREATE INDEX IF NOT EXISTS idx_member_coupons_member ON member_coupons(member_id);

CREATE TABLE IF NOT EXISTS point_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id     INTEGER NOT NULL,
  delta         INTEGER NOT NULL,
  reason        TEXT NOT NULL,             -- 화면에 보이는 사유
  order_id      TEXT,
  at            TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_point_log_member ON point_log(member_id);

-- 광고 메일 발송 기록
CREATE TABLE IF NOT EXISTS campaigns (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  subject       TEXT NOT NULL,
  body          TEXT NOT NULL,
  target_count  INTEGER NOT NULL DEFAULT 0,
  sent_count    INTEGER NOT NULL DEFAULT 0,
  by_email      TEXT NOT NULL,
  at            TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 방문 집계 (stats.js). 날짜 · 종류 · 항목별 횟수만 쌓는다. kind = '_salt' 는 그날의 방문자 구분용 임의 값(다음 날 지움)
CREATE TABLE IF NOT EXISTS stats_daily (
  day           TEXT NOT NULL,             -- 'YYYY-MM-DD' (한국 날짜)
  kind          TEXT NOT NULL,             -- visitors · pv(주소) · ref · country · lang · device · ev · evu · view_item · add_to_cart · global_click
  key           TEXT NOT NULL DEFAULT '',
  n             INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, key)
);
-- 오늘 다녀간 방문자의 해시 (같은 사람을 두 번 세지 않으려는 용도. 날이 바뀌면 지움)
CREATE TABLE IF NOT EXISTS stats_visitors (
  day           TEXT NOT NULL,
  vid           TEXT NOT NULL,
  mark          TEXT NOT NULL DEFAULT '',  -- '' = 방문, 그 밖에는 이벤트 이름
  PRIMARY KEY (day, vid, mark)
);
