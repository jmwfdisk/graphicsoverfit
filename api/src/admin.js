// api/src/admin.js — 관리자 API (/admin/api/*). 화면은 public/admin/ 의 정적 파일.
// 로그인 : 이메일 + 비밀번호 → HttpOnly 세션 쿠키(12시간). 모든 요청에서 세션을 다시 확인하고,
// 값을 바꾸는 요청은 같은 출처 + 전용 헤더를 요구한다. 바꾼 내용은 admin_log 에 남긴다.

import { json, readJson, nowIso, digits, clientIp, kstDate, randomCode, rateLimited } from "./util.js";
import { loadProducts, loadProduct, loadSettings, validateProduct, RETURN_SHIPPING_FEE } from "./catalog.js";
import { cancelOrder, canceledAmount } from "./toss.js";
import { notifyShipped, notifyCanceled } from "./notify.js";

const COOKIE = "gof_admin";
const SESSION_HOURS = 12;
const LOGINS_PER_WINDOW = 10;
const PBKDF2_ITER = 100000;
const MAX_IMAGE_BYTES = 1500000;
const PAGE = 50;
const REAL_ORDERS = `('PAID','WAITING_DEPOSIT','SHIPPED','CANCELED')`;   // 결제 단계까지 간 주문 (READY·FAILED 는 결제하지 않고 나간 주문)
const TAB_WHERE = {
  toship: `status = 'PAID'`, waiting: `status = 'WAITING_DEPOSIT'`, shipped: `status = 'SHIPPED'`,
  canceled: `status = 'CANCELED'`, all: `status IN ${REAL_ORDERS}`,
};
const CARRIERS = ["CJ대한통운", "한진택배", "우체국택배", "롯데택배", "로젠택배"];

const NO_STORE = { "Cache-Control": "no-store" };
const out = (body, status = 200, headers = {}) => json(body, status, { ...NO_STORE, ...headers });

// ---------- 비밀번호 · 세션 ----------

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// 저장 형식 : pbkdf2-sha256$반복수$salt(b64)$hash(b64). scripts/add-admin.mjs 가 같은 형식으로 만든다.
async function verifyPassword(password, stored) {
  const m = /^pbkdf2-sha256\$(\d+)\$([^$]+)\$([^$]+)$/.exec(stored || "");
  // 계정이 없어도 같은 계산을 해서 응답 시간으로 계정 유무를 알 수 없게 한다
  const iter = m ? Math.min(Number(m[1]), PBKDF2_ITER) : PBKDF2_ITER;
  const salt = m ? unb64(m[2]) : new Uint8Array(16);
  const got = await pbkdf2(password, salt, iter);
  return !!m && sameBytes(got, unb64(m[3]));
}

async function sha256Hex(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function cookieOf(request) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{20,})`).exec(request.headers.get("Cookie") || "");
  return m ? m[1] : "";
}

function setCookie(url, value, maxAge) {
  const secure = url.protocol === "https:" ? " Secure;" : "";
  return `${COOKIE}=${value}; HttpOnly;${secure} SameSite=Strict; Path=/admin; Max-Age=${maxAge}`;
}

async function sessionOf(request, env) {
  const token = cookieOf(request);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT s.email, s.expires_at, a.name FROM admin_sessions s JOIN admins a ON a.email = s.email WHERE s.token_hash = ?`
  ).bind(await sha256Hex(token)).first();
  if (!row || new Date(row.expires_at) <= new Date()) return null;
  return { email: row.email, name: row.name };
}

async function login(request, env, url) {
  if (await rateLimited(env, "login", clientIp(request), LOGINS_PER_WINDOW, false)) return out({ error: "TOO_MANY_ATTEMPTS" }, 429);
  const body = await readJson(request);
  const email = String(body && body.email || "").trim().toLowerCase();
  const password = String(body && body.password || "");
  if (!email || !password || email.length > 120 || password.length > 200) return out({ error: "BAD_LOGIN" }, 401);

  const admin = await env.DB.prepare(`SELECT email, name, pw_hash FROM admins WHERE email = ?`).bind(email).first();
  if (!(await verifyPassword(password, admin && admin.pw_hash))) return out({ error: "BAD_LOGIN" }, 401);

  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const token = b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const expires = new Date(Date.now() + SESSION_HOURS * 3600000).toISOString();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM admin_sessions WHERE expires_at < ?`).bind(nowIso()),
    env.DB.prepare(`INSERT INTO admin_sessions (token_hash, email, expires_at) VALUES (?, ?, ?)`).bind(await sha256Hex(token), admin.email, expires),
  ]);
  await log(env, admin.email, "login", "", "");
  return out({ ok: true, email: admin.email, name: admin.name }, 200, { "Set-Cookie": setCookie(url, token, SESSION_HOURS * 3600) });
}

async function logout(request, env, url) {
  const token = cookieOf(request);
  if (token) await env.DB.prepare(`DELETE FROM admin_sessions WHERE token_hash = ?`).bind(await sha256Hex(token)).run();
  return out({ ok: true }, 200, { "Set-Cookie": setCookie(url, "", 0) });
}

async function log(env, email, action, target, detail) {
  try {
    await env.DB.prepare(`INSERT INTO admin_log (email, action, target, detail) VALUES (?, ?, ?, ?)`)
      .bind(email, action, String(target || ""), typeof detail === "string" ? detail : JSON.stringify(detail || {})).run();
  } catch (e) { console.log("[admin] log failed", e && e.message || e); }
}

// ---------- 라우터 ----------

export async function handleAdmin(request, env, ctx, url) {
  const path = url.pathname.slice("/admin/api".length) || "/";
  const method = request.method;

  // 값을 바꾸는 요청은 같은 출처의 관리자 화면에서 온 것만 받는다 (다른 사이트가 쿠키를 실어 보내는 요청 차단)
  if (method !== "GET") {
    const origin = request.headers.get("Origin");
    if ((origin && origin !== url.origin) || request.headers.get("X-GOF-Admin") !== "1") return out({ error: "FORBIDDEN" }, 403);
  }

  if (method === "POST" && path === "/login") return login(request, env, url);
  if (method === "POST" && path === "/logout") return logout(request, env, url);

  const me = await sessionOf(request, env);
  if (!me) return out({ error: "UNAUTHORIZED" }, 401);

  let m;
  if (method === "GET" && path === "/me") return out({ ...me, siteUrl: env.SITE_URL || "", carriers: CARRIERS, returnShippingFee: RETURN_SHIPPING_FEE });
  if (method === "GET" && path === "/summary") return summary(env);

  if (method === "GET" && path === "/orders") return listOrders(env, url);
  if (method === "GET" && path === "/orders.csv") return ordersCsv(env, url);
  if ((m = /^\/orders\/(GOF-\d{6}-[A-Z0-9]{6})$/.exec(path)) && method === "GET") return getOrder(env, m[1]);
  if ((m = /^\/orders\/(GOF-\d{6}-[A-Z0-9]{6})\/(ship|memo|cancel)$/.exec(path)) && method === "POST") {
    const body = await readJson(request);
    if (!body) return out({ error: "BAD_JSON" }, 400);
    const order = await env.DB.prepare(`SELECT * FROM orders WHERE order_id = ?`).bind(m[1]).first();
    if (!order) return out({ error: "ORDER_NOT_FOUND" }, 404);
    if (m[2] === "ship") return shipOrder(env, ctx, me, order, body);
    if (m[2] === "memo") return memoOrder(env, me, order, body);
    return cancel(env, me, order, body);
  }

  if (method === "GET" && path === "/returns") return listReturns(env);
  if ((m = /^\/returns\/(RT-\d{6}-[A-Z0-9]{4})\/(status|refund)$/.exec(path)) && method === "POST") {
    const body = await readJson(request);
    if (!body) return out({ error: "BAD_JSON" }, 400);
    return m[2] === "status" ? returnStatus(env, me, m[1], body) : returnRefund(env, me, m[1], body);
  }

  if (method === "GET" && path === "/products") return out({ products: await loadProducts(env, { includeHidden: true }), today: kstDate() });
  if (method === "POST" && path === "/products") return saveProduct(request, env, me, null);
  if ((m = /^\/products\/([a-z0-9-]{1,60})$/.exec(path))) {
    if (method === "GET") { const p = await loadProduct(env, m[1]); return p ? out({ product: p }) : out({ error: "NOT_FOUND" }, 404); }
    if (method === "PUT") return saveProduct(request, env, me, m[1]);
    if (method === "DELETE") return deleteProduct(env, me, m[1]);
  }
  if (method === "POST" && path === "/uploads") return upload(request, env, me);

  if (method === "GET" && path === "/settings") return out({ settings: await loadSettings(env) });
  if (method === "PUT" && path === "/settings") return saveSettings(request, env, me);
  if (method === "GET" && path === "/log") {
    const { results } = await env.DB.prepare(`SELECT at, email, action, target, detail FROM admin_log ORDER BY id DESC LIMIT 100`).all();
    return out({ log: results || [] });
  }

  return out({ error: "NOT_FOUND" }, 404);
}

// ---------- 주문 ----------

function parse(s, fallback) { try { return JSON.parse(s) ?? fallback; } catch (e) { return fallback; } }

function orderRow(o) {
  return {
    orderId: o.order_id, status: o.status, amount: o.amount, orderName: o.order_name, method: o.method,
    approvedAt: o.approved_at, createdAt: o.created_at, items: parse(o.items_json, []), buyer: parse(o.buyer_json, {}),
    carrier: o.carrier, trackingNo: o.tracking_no, shippedAt: o.shipped_at, canceledAmount: canceledAmount(o.payment_json),
  };
}

function searchClause(q) {
  if (!q) return { sql: "", args: [] };
  const like = (s) => "%" + s.replace(/[\\%_]/g, "\\$&") + "%";
  const d = digits(q);
  const parts = [`order_id LIKE ? ESCAPE '\\'`, `buyer_json LIKE ? ESCAPE '\\'`];
  const args = [like(q.toUpperCase()), like(q)];
  if (d.length >= 4) { parts.push(`buyer_json LIKE ? ESCAPE '\\'`); args.push(like(d)); }
  return { sql: ` AND (${parts.join(" OR ")})`, args };
}

async function listOrders(env, url) {
  const tab = TAB_WHERE[url.searchParams.get("tab")] ? url.searchParams.get("tab") : "toship";
  const q = (url.searchParams.get("q") || "").trim().slice(0, 60);
  const page = Math.max(1, parseInt(url.searchParams.get("page"), 10) || 1);
  const s = searchClause(q);
  const { results } = await env.DB.prepare(
    `SELECT * FROM orders WHERE ${TAB_WHERE[tab]}${s.sql} ORDER BY created_at DESC LIMIT ? OFFSET ?`
  ).bind(...s.args, PAGE + 1, (page - 1) * PAGE).all();
  const rows = results || [];
  const counts = await env.DB.prepare(`SELECT status, COUNT(*) AS n FROM orders WHERE status IN ${REAL_ORDERS} GROUP BY status`).all();
  const by = Object.fromEntries((counts.results || []).map((r) => [r.status, r.n]));
  return out({
    tab, page, hasMore: rows.length > PAGE, orders: rows.slice(0, PAGE).map(orderRow),
    counts: { toship: by.PAID || 0, waiting: by.WAITING_DEPOSIT || 0, shipped: by.SHIPPED || 0, canceled: by.CANCELED || 0,
      all: Object.values(by).reduce((a, b) => a + b, 0) },
  });
}

async function summary(env) {
  const month = kstDate().slice(0, 7);
  const [st, ret, sales] = await Promise.all([
    env.DB.prepare(`SELECT status, COUNT(*) AS n FROM orders WHERE status IN ('PAID','WAITING_DEPOSIT') GROUP BY status`).all(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM returns WHERE status = 'RECEIVED'`).first(),
    env.DB.prepare(`SELECT amount, payment_json FROM orders WHERE status IN ('PAID','SHIPPED') AND approved_at LIKE ?`).bind(month + "%").all(),
  ]);
  const by = Object.fromEntries((st.results || []).map((r) => [r.status, r.n]));
  const rows = sales.results || [];
  return out({
    toShip: by.PAID || 0, waiting: by.WAITING_DEPOSIT || 0, returns: (ret && ret.n) || 0,
    monthSales: rows.reduce((s, r) => s + r.amount - canceledAmount(r.payment_json), 0), monthOrders: rows.length,
  });
}

async function getOrder(env, id) {
  const o = await env.DB.prepare(`SELECT * FROM orders WHERE order_id = ?`).bind(id).first();
  if (!o) return out({ error: "ORDER_NOT_FOUND" }, 404);
  const { results } = await env.DB.prepare(`SELECT * FROM returns WHERE order_id = ? ORDER BY created_at DESC`).bind(id).all();
  const p = parse(o.payment_json, {});
  return out({
    order: {
      ...orderRow(o), shipping: parse(o.shipping_json, {}), memo: o.admin_memo || "", updatedAt: o.updated_at,
      cancels: (p.cancels || []).map((c) => ({ amount: c.cancelAmount, reason: c.cancelReason, at: c.canceledAt })),
      virtualAccount: p.virtualAccount ? { bank: p.virtualAccount.bankCode, accountNumber: p.virtualAccount.accountNumber, dueDate: p.virtualAccount.dueDate } : null,
    },
    returns: (results || []).map(returnRow),
  });
}

async function shipOrder(env, ctx, me, order, body) {
  if (!["PAID", "SHIPPED"].includes(order.status)) return out({ error: "NOT_SHIPPABLE", status: order.status }, 409);
  const carrier = String(body.carrier || "").trim();
  const trackingNo = digits(body.trackingNo);
  if (!CARRIERS.includes(carrier)) return out({ error: "BAD_CARRIER" }, 400);
  if (trackingNo.length < 8 || trackingNo.length > 20) return out({ error: "BAD_TRACKING" }, 400);

  const shippedAt = order.shipped_at || nowIso();
  await env.DB.prepare(`UPDATE orders SET status = 'SHIPPED', carrier = ?, tracking_no = ?, shipped_at = ?, updated_at = ? WHERE order_id = ? AND status IN ('PAID','SHIPPED')`)
    .bind(carrier, trackingNo, shippedAt, nowIso(), order.order_id).run();
  await log(env, me.email, "order.ship", order.order_id, { carrier, trackingNo });
  if (body.notify !== false) {
    ctx.waitUntil(notifyShipped(env, { ...order, carrier, tracking_no: trackingNo }, parse(order.items_json, []), parse(order.buyer_json, {}), parse(order.shipping_json, {})));
  }
  return out({ ok: true, status: "SHIPPED" });
}

async function memoOrder(env, me, order, body) {
  const memo = String(body.memo || "").slice(0, 1000);
  await env.DB.prepare(`UPDATE orders SET admin_memo = ?, updated_at = ? WHERE order_id = ?`).bind(memo, nowIso(), order.order_id).run();
  await log(env, me.email, "order.memo", order.order_id, "");
  return out({ ok: true });
}

async function cancel(env, me, order, body) {
  const r = await cancelOrder(env, order, { amount: body.amount, reason: body.reason, refundAccount: body.refundAccount });
  await log(env, me.email, r.ok ? "order.cancel" : "order.cancel.failed", order.order_id, { amount: body.amount ?? "ALL", reason: body.reason || "", result: r.ok ? r.status : r.error });
  if (!r.ok) return out({ error: r.error, message: r.message || "" }, r.http);
  await tellCanceled(env, order, r);
  return out(r);
}

// 취소·환불이 끝나면 고객에게 알린다 (메일이 실패해도 취소 결과는 그대로 돌려준다)
async function tellCanceled(env, order, r, returnId) {
  try {
    const amount = r.canceledAmount - canceledAmount(order.payment_json);
    if (amount > 0) await notifyCanceled(env, order, parse(order.items_json, []), parse(order.buyer_json, {}), { amount, totalCanceled: r.canceledAmount, returnId });
  } catch (e) { console.log("[notify] 취소 안내 실패", e); }
}

function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;   // 엑셀이 수식으로 실행하지 않도록
  return `"${s.replace(/"/g, '""')}"`;
}

async function ordersCsv(env, url) {
  const tab = TAB_WHERE[url.searchParams.get("tab")] ? url.searchParams.get("tab") : "toship";
  const { results } = await env.DB.prepare(`SELECT * FROM orders WHERE ${TAB_WHERE[tab]} ORDER BY created_at DESC LIMIT 2000`).all();
  const head = ["주문번호", "상태", "결제 시각", "이름", "연락처", "이메일", "우편번호", "주소", "배송 메모", "품목", "금액", "결제 수단", "택배사", "송장 번호"];
  const lines = (results || []).map((o) => {
    const b = parse(o.buyer_json, {}), s = parse(o.shipping_json, {});
    const items = parse(o.items_json, []).map((it) => `${it.name} / ${it.color} / ${it.size} × ${it.qty}`).join("; ");
    return [o.order_id, o.status, o.approved_at || "", b.name, b.phone, b.email, s.zip, `${s.addr1 || ""} ${s.addr2 || ""}`.trim(), s.memo || "",
      items, o.amount, o.method || "", o.carrier || "", o.tracking_no || ""].map(csvCell).join(",");
  });
  return new Response("﻿" + [head.map(csvCell).join(","), ...lines].join("\r\n"), {
    headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="gof-orders-${tab}-${kstDate()}.csv"` },
  });
}

// ---------- 교환 · 반품 ----------

function returnRow(r) {
  const items = parse(r.items_json, []);
  const itemsTotal = items.reduce((s, it) => s + (it.unitPrice || 0) * it.qty, 0);
  return {
    returnId: r.return_id, orderId: r.order_id, type: r.type, reason: r.reason, items, detail: r.detail || "",
    refundAccount: parse(r.refund_account_json, null), status: r.status, createdAt: r.created_at,
    // 반품 환불 제안액 : 품목 금액에서 단순 변심이면 왕복 배송비를 뺀다
    suggestedRefund: r.type === "RETURN" ? Math.max(0, itemsTotal - (r.reason === "CHANGE_OF_MIND" ? RETURN_SHIPPING_FEE : 0)) : 0,
    order: r.o_status ? { status: r.o_status, amount: r.o_amount, method: r.o_method, buyer: parse(r.o_buyer, {}), canceledAmount: canceledAmount(r.o_payment) } : undefined,
  };
}

async function listReturns(env) {
  const { results } = await env.DB.prepare(
    `SELECT r.*, o.status AS o_status, o.amount AS o_amount, o.method AS o_method, o.buyer_json AS o_buyer, o.payment_json AS o_payment
     FROM returns r JOIN orders o ON o.order_id = r.order_id ORDER BY r.created_at DESC LIMIT 200`
  ).all();
  return out({ returns: (results || []).map(returnRow) });
}

async function returnStatus(env, me, id, body) {
  if (!["RECEIVED", "APPROVED", "REJECTED", "EXCHANGED"].includes(body.status)) return out({ error: "BAD_STATUS" }, 400);
  const r = await env.DB.prepare(`UPDATE returns SET status = ?, updated_at = ? WHERE return_id = ? AND status != 'REFUNDED'`).bind(body.status, nowIso(), id).run();
  if (!r.meta || !r.meta.changes) return out({ error: "NOT_CHANGEABLE" }, 409);
  await log(env, me.email, "return.status", id, body.status);
  return out({ ok: true });
}

async function returnRefund(env, me, id, body) {
  const ret = await env.DB.prepare(`SELECT * FROM returns WHERE return_id = ?`).bind(id).first();
  if (!ret) return out({ error: "NOT_FOUND" }, 404);
  if (ret.status === "REFUNDED") return out({ error: "ALREADY_REFUNDED" }, 409);
  const order = await env.DB.prepare(`SELECT * FROM orders WHERE order_id = ?`).bind(ret.order_id).first();
  if (!order) return out({ error: "ORDER_NOT_FOUND" }, 404);
  const acct = parse(ret.refund_account_json, null);
  const r = await cancelOrder(env, order, {
    amount: body.amount, reason: `반품 ${id}`,
    refundAccount: acct ? { bank: body.bankCode || acct.bank, accountNumber: acct.number, holderName: acct.holder } : null,
  });
  await log(env, me.email, r.ok ? "return.refund" : "return.refund.failed", id, { amount: body.amount, result: r.ok ? r.status : r.error });
  if (!r.ok) return out({ error: r.error, message: r.message || "" }, r.http);
  await env.DB.prepare(`UPDATE returns SET status = 'REFUNDED', updated_at = ? WHERE return_id = ?`).bind(nowIso(), id).run();
  await tellCanceled(env, order, r, id);
  return out(r);
}

// ---------- 상품 ----------

async function saveProduct(request, env, me, id) {
  const body = await readJson(request);
  if (!body || typeof body !== "object") return out({ error: "BAD_JSON" }, 400);
  const v = validateProduct(id ? { ...body, id } : body);   // 수정할 때 id 는 주소의 것만 쓴다 (id 변경 불가)
  if (!v.ok) return out({ error: v.error, field: v.field }, 400);
  const row = v.row;
  const exists = await env.DB.prepare(`SELECT id FROM products WHERE id = ?`).bind(row.id).first();
  if (id && !exists) return out({ error: "NOT_FOUND" }, 404);
  if (!id && exists) return out({ error: "ID_TAKEN", field: "id" }, 409);

  const cols = Object.keys(row);
  if (exists) {
    const set = cols.filter((c) => c !== "id").map((c) => `${c} = ?`).join(", ");
    await env.DB.prepare(`UPDATE products SET ${set}, updated_at = ? WHERE id = ?`)
      .bind(...cols.filter((c) => c !== "id").map((c) => row[c]), nowIso(), row.id).run();
  } else {
    await env.DB.prepare(`INSERT INTO products (${cols.join(", ")}, updated_at) VALUES (${cols.map(() => "?").join(", ")}, ?)`)
      .bind(...cols.map((c) => row[c]), nowIso()).run();
  }
  await log(env, me.email, exists ? "product.update" : "product.create", row.id, { price: row.price, status: row.status, soldOut: row.sold_out_json, limitedUntil: row.limited_until });
  return out({ ok: true, product: await loadProduct(env, row.id) });
}

async function deleteProduct(env, me, id) {
  const r = await env.DB.prepare(`DELETE FROM products WHERE id = ?`).bind(id).run();
  if (!r.meta || !r.meta.changes) return out({ error: "NOT_FOUND" }, 404);
  const s = await loadSettings(env);
  if (s.featured.includes(id)) {
    await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('featured', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .bind(JSON.stringify(s.featured.filter((x) => x !== id))).run();
  }
  await log(env, me.email, "product.delete", id, "");
  return out({ ok: true });
}

// 파일 앞부분으로 실제 형식을 확인한다 (요청이 말한 Content-Type 은 믿지 않는다)
function sniffImage(u8) {
  if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return "image/jpeg";
  if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) return "image/png";
  if (u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 && u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) return "image/webp";
  return null;
}

async function upload(request, env, me) {
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > MAX_IMAGE_BYTES) return out({ error: "TOO_LARGE" }, 413);
  const buf = await request.arrayBuffer();
  if (buf.byteLength === 0 || buf.byteLength > MAX_IMAGE_BYTES) return out({ error: "TOO_LARGE" }, 413);
  const mime = sniffImage(new Uint8Array(buf.slice(0, 12)));
  if (!mime) return out({ error: "NOT_AN_IMAGE" }, 415);
  const id = randomCode(16).toLowerCase();
  await env.DB.prepare(`INSERT INTO images (id, mime, bytes) VALUES (?, ?, ?)`).bind(id, mime, buf).run();
  await log(env, me.email, "image.upload", id, { bytes: buf.byteLength, mime });
  return out({ ok: true, path: "/img/" + id });
}

// ---------- 설정 ----------

async function saveSettings(request, env, me) {
  const body = await readJson(request);
  if (!body) return out({ error: "BAD_JSON" }, 400);
  const notice = String(body.notice ?? "").trim().slice(0, 200);
  if (!Array.isArray(body.featured) || body.featured.length > 8) return out({ error: "BAD_FEATURED" }, 400);
  const ids = new Set((await loadProducts(env, { includeHidden: true })).map((p) => p.id));
  const featured = [...new Set(body.featured.map(String))].filter((id) => ids.has(id));
  const up = `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
  await env.DB.batch([env.DB.prepare(up).bind("notice", notice), env.DB.prepare(up).bind("featured", JSON.stringify(featured))]);
  await log(env, me.email, "settings.save", "", { notice, featured });
  return out({ ok: true, settings: { notice, featured } });
}
