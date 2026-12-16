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

-- 주문 조회 실패 카운터 (IP 기준 5회/10분)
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
