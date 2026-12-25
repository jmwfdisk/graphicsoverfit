// api/src/index.js — Graphics Overfit Shop API (Cloudflare Worker + D1)
// 라우트:
//   POST /orders               장바구니 → 서버 가격으로 주문 생성 (READY)
//   POST /payments/confirm     토스 승인 (금액 대조, 멱등)
//   POST /webhooks/toss        PAYMENT_STATUS_CHANGED (가상계좌 입금·취소)
//   GET  /orders/lookup        주문번호+연락처 본인 확인 (반품용)
//   POST /returns              교환·반품 접수
//   GET  /products             스토어 화면용 상품 목록 + 스토어 설정
//   GET  /img/:id              관리자가 올린 상품 사진
//   /admin/api/*               관리자 API (세션 쿠키) — admin.js. 관리자 화면은 public/admin/ 정적 파일
//   /auth/* · /me/*          회원 로그인(카카오·구글) · 내 정보·주문·쿠폰·적립금 — members.js (Authorization: Bearer 토큰)
//   POST /t                    방문 집계 한 줄 (쿠키 없음) — stats.js
//   scheduled (매일)           결제하지 않은 주문서 · 지난 요청 제한 기록 삭제
//   GET  /health

import { priceItems, loadProducts, loadSettings, saleEnded, RETURN_SHIPPING_FEE } from "./catalog.js";
import { notifyOrderPaid, notifyReturnReceived } from "./notify.js";
import { json, readJson, nowIso, digits, clientIp, kstDate, yymmdd, randomCode, rateLimited, attempt, failedAttempt, clearAttempts } from "./util.js";
import { tossFetch, statusFromToss, canceledAmount } from "./toss.js";
import { handleAdmin } from "./admin.js";
import { trackHit } from "./stats.js";
import { handleMember, isMemberPath, memberOf, prepareDiscount, reserveDiscount, releaseStale, releaseDiscount, discountReleased, onOrderPaid, onOrderClosed } from "./members.js";

const RETURN_WINDOW_DAYS = 14; // 폼 허용 기간 (승인일 기준). 실제 7일 규정은 관리자가 수령일로 판단
const LOOKUP_MAX_FAILS = 5;
const LOOKUP_BLOCK_MIN = 10;
const UNPAID_KEEP_DAYS = 30;     // 결제하지 않은 주문서를 지우기까지
const ORDERS_PER_WINDOW = 20;   // IP당 10분에 주문 생성
const CONFIRMS_PER_WINDOW = 30; // IP당 10분에 결제 승인 시도

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(env, origin);

    // 관리자 API 는 같은 출처의 관리자 화면만 쓰므로 CORS 허용 헤더를 붙이지 않는다
    if (url.pathname.startsWith("/admin/api/")) {
      try { return await handleAdmin(request, env, ctx, url); }
      catch (e) { console.log("[admin] unhandled", e && e.stack || e); return json({ error: "INTERNAL" }, 500, { "Cache-Control": "no-store" }); }
    }
    if (url.pathname === "/admin") return Response.redirect(url.origin + "/admin/", 302);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    try {
      if (request.method === "GET" && url.pathname.startsWith("/img/")) return await serveImage(env, url.pathname.slice(5));
      if (request.method === "POST" && url.pathname === "/t") {
        try { return await trackHit(request, env, cors["Access-Control-Allow-Origin"]); }
        catch (e) { console.log("[stats] error", e && e.message || e); return new Response(null, { status: 204 }); }
      }
      if (isMemberPath(url.pathname)) {
        const r = await handleMember(request, env, ctx, url);
        if (r.status >= 300 && r.status < 400) return r;   // 로그인 왕복의 주소 이동은 그대로 보낸다
        for (const [k, v] of Object.entries(cors)) r.headers.set(k, v);
        return r;
      }
      const route = `${request.method} ${url.pathname}`;
      let res;
      switch (route) {
        case "GET /health":               res = json({ ok: true, time: new Date().toISOString() }); break;
        case "POST /orders":              res = await createOrder(request, env); break;
        case "POST /payments/confirm":    res = await confirmPayment(request, env, ctx); break;
        case "POST /webhooks/toss":       res = await tossWebhook(request, env); break;
        case "GET /orders/lookup":        res = await lookupOrder(request, env, url); break;
        case "POST /returns":             res = await createReturn(request, env, ctx); break;
        case "GET /products":             res = await listProducts(env); break;
        default:                          res = json({ error: "NOT_FOUND" }, 404);
      }
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      console.log("[api] unhandled", e && e.stack || e);
      const res = json({ error: "INTERNAL" }, 500);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(purgeOld(env).catch((e) => console.log("[purge] error", e && e.stack || e)));
  },
};

// 결제하지 않은 주문서(이름 · 연락처 · 주소)는 UNPAID_KEEP_DAYS 일 뒤에 지운다. 잡아 둔 쿠폰 · 적립금이 있으면 먼저 돌려준다.
// 요청 제한 · 조회 실패 기록(IP)은 하루가 지나면 쓸모가 없으므로 같이 지운다. 환불이 끝난 반품에 환불 계좌가 남아 있으면 그것도 지운다.
async function purgeOld(env) {
  const sqlTime = (ms) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);   // created_at 과 같은 모양
  const cutoff = sqlTime(Date.now() - UNPAID_KEEP_DAYS * 86400000);
  const dayAgo = Date.now() - 86400000;
  const { results } = await env.DB.prepare(
    `SELECT order_id, member_id, discount_json FROM orders WHERE status IN ('READY','FAILED') AND created_at <= ? AND member_id IS NOT NULL AND discount_json IS NOT NULL`
  ).bind(cutoff).all();
  for (const o of results || []) await releaseDiscount(env, o, "결제하지 않은 주문의 적립금 반환");
  const del = await env.DB.prepare(`DELETE FROM orders WHERE status IN ('READY','FAILED') AND created_at <= ?`).bind(cutoff).run();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM lookup_attempts WHERE updated_at <= ? AND (blocked_until IS NULL OR blocked_until <= ?)`).bind(new Date(dayAgo).toISOString(), nowIso()),
    env.DB.prepare(`DELETE FROM rate_limits WHERE window_start <= ?`).bind(new Date(dayAgo).toISOString()),
    env.DB.prepare(`UPDATE returns SET refund_account_json = NULL WHERE status = 'REFUNDED' AND refund_account_json IS NOT NULL`),
  ]);
  console.log("[purge] unpaid orders deleted", del.meta ? del.meta.changes : 0);
}

// ---------- helpers ----------

function corsHeaders(env, origin) {
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const h = {
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
  // 로컬 개발 주소는 포트와 무관하게 허용 (python http.server 8080, Live Server 5501 등)
  const isLocalDev = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
  if (allowed.includes(origin) || isLocalDev) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function validBuyer(b) {
  return b && typeof b.name === "string" && b.name.trim().length >= 1 && b.name.length <= 40
    && /^\d{9,11}$/.test(digits(b.phone))
    && typeof b.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email) && b.email.length <= 120;
}

function validShipping(s) {
  return s && /^\d{5}$/.test(String(s.zip || "")) && typeof s.addr1 === "string" && s.addr1.trim().length >= 3 && s.addr1.length <= 200
    && typeof s.addr2 === "string" && s.addr2.length <= 200 && (s.memo == null || (typeof s.memo === "string" && s.memo.length <= 200));
}

// ---------- GET /products · /img ----------

// 스토어 화면이 읽는 상품 목록. 숨김 상품은 빼고, 한정 판매가 끝난 상품은 ended 로 표시해 보낸다.
async function listProducts(env) {
  const [products, settings] = await Promise.all([loadProducts(env), loadSettings(env)]);
  const today = kstDate();
  const res = json({ products: products.map(({ status, sort, updatedAt, ...p }) => ({ ...p, ended: saleEnded(p, today) })), settings });
  res.headers.set("Cache-Control", "public, max-age=60");
  return res;
}

async function serveImage(env, id) {
  const row = /^[a-z0-9]{8,32}$/.test(id) ? await env.DB.prepare(`SELECT mime, bytes FROM images WHERE id = ?`).bind(id).first() : null;
  if (!row) return new Response("Not found", { status: 404 });
  return new Response(row.bytes instanceof ArrayBuffer ? row.bytes : new Uint8Array(row.bytes), {
    headers: {
      "Content-Type": row.mime, "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*",
    },
  });
}

// ---------- POST /orders ----------

async function createOrder(request, env) {
  if (await rateLimited(env, "orders", clientIp(request), ORDERS_PER_WINDOW)) return json({ error: "TOO_MANY_REQUESTS" }, 429);
  const body = await readJson(request);
  if (!body) return json({ error: "BAD_JSON" }, 400);
  if (!validBuyer(body.buyer)) return json({ error: "BAD_BUYER" }, 400);
  if (!validShipping(body.shipping)) return json({ error: "BAD_SHIPPING" }, 400);

  const priced = await priceItems(env, body.items);
  if (!priced.ok) return json({ error: priced.error }, 400);

  // 회원 주문 : 로그인 토큰이 실려 왔으면 쿠폰·적립금을 서버가 계산해 적용한다 (토큰이 틀리면 주문을 만들지 않는다)
  let member = null, disc = { ok: true, discount: null, amount: priced.amount };
  if (request.headers.get("Authorization")) {
    member = await memberOf(request, env);
    if (!member) return json({ error: "LOGIN_EXPIRED" }, 401);
    await releaseStale(env, member.id, 0);   // 이전에 결제하지 않고 둔 주문이 잡고 있던 쿠폰·적립금을 먼저 푼다
    member = await env.DB.prepare(`SELECT * FROM members WHERE id = ?`).bind(member.id).first();
    disc = await prepareDiscount(env, member, priced.amount, body);
    if (!disc.ok) return json({ error: disc.error }, 400);
  } else if (body.memberCouponId || body.pointsUse) {
    return json({ error: "LOGIN_EXPIRED" }, 401);
  }

  const buyer = { name: body.buyer.name.trim(), phone: digits(body.buyer.phone), email: body.buyer.email.trim() };
  const shipping = { zip: String(body.shipping.zip), addr1: body.shipping.addr1.trim(), addr2: body.shipping.addr2.trim(), memo: (body.shipping.memo || "").trim() };

  let orderId;
  for (let i = 0; i < 5; i++) {
    orderId = `GOF-${yymmdd()}-${randomCode(6)}`;
    try {
      await env.DB.prepare(
        `INSERT INTO orders (order_id, status, amount, order_name, items_json, buyer_json, shipping_json, member_id, discount_json) VALUES (?, 'READY', ?, ?, ?, ?, ?, ?, ?)`
      ).bind(orderId, disc.amount, priced.orderName, JSON.stringify(priced.items), JSON.stringify(buyer), JSON.stringify(shipping),
        member ? member.id : null, disc.discount ? JSON.stringify(disc.discount) : null).run();
      break;
    } catch (e) {
      if (i === 4) throw e; // 충돌 5회면 포기
    }
  }
  if (disc.discount) {
    const held = await reserveDiscount(env, member, orderId, disc.discount);
    if (!held.ok) {
      await env.DB.prepare(`DELETE FROM orders WHERE order_id = ? AND status = 'READY'`).bind(orderId).run();
      return json({ error: held.error }, 409);
    }
  }
  return json({ orderId, amount: disc.amount, orderName: priced.orderName, subtotal: priced.amount, discount: disc.discount });
}

// ---------- POST /payments/confirm ----------

async function confirmPayment(request, env, ctx) {
  if (await rateLimited(env, "confirm", clientIp(request), CONFIRMS_PER_WINDOW)) return json({ error: "TOO_MANY_REQUESTS" }, 429);
  const body = await readJson(request);
  if (!body || typeof body.paymentKey !== "string" || typeof body.orderId !== "string") return json({ error: "BAD_REQUEST" }, 400);
  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount <= 0) return json({ error: "BAD_AMOUNT" }, 400);

  const order = await env.DB.prepare(`SELECT * FROM orders WHERE order_id = ?`).bind(body.orderId).first();
  if (!order) return json({ error: "ORDER_NOT_FOUND" }, 404);

  // 멱등: 이미 승인된 주문은 저장값 반환. 그 결제의 결제 키를 같이 보낸 요청에만 (주문번호만 아는 사람에게 주문 내용을 보이지 않는다)
  if (["PAID", "WAITING_DEPOSIT", "SHIPPED"].includes(order.status)) {
    if (!order.payment_key || order.payment_key !== body.paymentKey) return json({ error: "ALREADY_PROCESSED" }, 409);
    return json(orderSummary(order));
  }
  if (order.status !== "READY") return json({ error: "ORDER_NOT_PAYABLE", status: order.status }, 409);
  // 이 주문 몫으로 잡아 둔 쿠폰·적립금이 이미 풀렸으면(오래 두었거나 새 주문을 만든 경우) 할인된 금액으로 결제하지 못하게 한다
  if (discountReleased(order)) return json({ error: "DISCOUNT_EXPIRED" }, 409);

  // 금액 위변조 방지: 서버 금액과 완전히 같을 때만
  if (order.amount !== amount) {
    console.log("[confirm] amount mismatch", order.order_id, order.amount, amount);
    return json({ error: "AMOUNT_MISMATCH" }, 400);
  }

  const t = await tossFetch(env, "/payments/confirm", { paymentKey: body.paymentKey, orderId: body.orderId, amount });
  if (!t.ok) {
    // 승인 실패로 주문을 닫지 않는다 — 주문번호만 아는 제3자가 가짜 paymentKey로 남의 주문을 막을 수 없게 하고, 일시 오류 뒤 재시도도 허용.
    // 같은 주문의 다른 요청이 그 사이 승인을 끝냈으면 그 결과를 돌려준다.
    const latest = await env.DB.prepare(`SELECT * FROM orders WHERE order_id = ?`).bind(order.order_id).first();
    if (latest && ["PAID", "WAITING_DEPOSIT", "SHIPPED"].includes(latest.status) && latest.payment_key === body.paymentKey) return json(orderSummary(latest));
    console.log("[confirm] toss failed", order.order_id, t.status, t.data && t.data.code);
    return json({ error: t.data.code || "TOSS_CONFIRM_FAILED", message: t.data.message || "" }, 402);
  }

  const p = t.data;
  const status = statusFromToss(p, order.status);
  await env.DB.prepare(
    `UPDATE orders SET status = ?, payment_key = ?, method = ?, approved_at = ?, payment_json = ?, updated_at = ? WHERE order_id = ?`
  ).bind(status, p.paymentKey, p.method || null, p.approvedAt || null, JSON.stringify(p), nowIso(), order.order_id).run();

  const updated = { ...order, status, payment_key: p.paymentKey, method: p.method, approved_at: p.approvedAt, payment_json: JSON.stringify(p) };
  if (status === "PAID") {
    await onOrderPaid(env, updated);
    ctx.waitUntil(notifyOrderPaid(env, updated, JSON.parse(order.items_json), JSON.parse(order.buyer_json), JSON.parse(order.shipping_json)));
  }
  return json(orderSummary(updated));
}

function orderSummary(order) {
  const p = order.payment_json ? JSON.parse(order.payment_json) : {};
  const out = {
    ok: true,
    orderId: order.order_id,
    status: order.status,
    amount: order.amount,
    orderName: order.order_name,
    method: order.method,
    approvedAt: order.approved_at,
    items: JSON.parse(order.items_json),
  };
  if (p.virtualAccount) {
    out.virtualAccount = {
      bank: p.virtualAccount.bankCode, accountNumber: p.virtualAccount.accountNumber,
      customerName: p.virtualAccount.customerName, dueDate: p.virtualAccount.dueDate,
    };
  }
  return out;
}

// ---------- POST /webhooks/toss ----------

async function tossWebhook(request, env) {
  const body = await readJson(request);
  if (!body) return json({ error: "BAD_JSON" }, 400);
  // v2 웹훅: { eventType: "PAYMENT_STATUS_CHANGED", data: { paymentKey, orderId, status, ... } }
  const data = body.data || body;
  const paymentKey = data.paymentKey;
  if (!paymentKey) return json({ ok: true, ignored: true });

  // 웹훅 본문을 믿지 않고 토스에 재조회
  const t = await tossFetch(env, `/payments/${encodeURIComponent(paymentKey)}`);
  if (!t.ok) return json({ ok: false }, 502);
  const p = t.data;

  const order = await env.DB.prepare(`SELECT * FROM orders WHERE order_id = ?`).bind(p.orderId).first();
  if (!order) return json({ ok: true, ignored: true });

  const status = statusFromToss(p, order.status);
  const wasPaid = order.status === "PAID" || order.status === "SHIPPED";
  await env.DB.prepare(
    `UPDATE orders SET status = ?, payment_key = ?, method = ?, approved_at = ?, payment_json = ?, updated_at = ? WHERE order_id = ?`
  ).bind(status, p.paymentKey, p.method || order.method, p.approvedAt || order.approved_at, JSON.stringify(p), nowIso(), order.order_id).run();

  if (status === "PAID" && !wasPaid) {
    await onOrderPaid(env, order);
    await notifyOrderPaid(env, { ...order, status, method: p.method, approved_at: p.approvedAt, amount: order.amount },
      JSON.parse(order.items_json), JSON.parse(order.buyer_json), JSON.parse(order.shipping_json));
  }
  if ((status === "CANCELED" || status === "FAILED") && order.status !== status) await onOrderClosed(env, order);
  if (status === "CANCELED") {
    await env.DB.prepare(`UPDATE returns SET status = 'REFUNDED', refund_account_json = NULL, updated_at = ? WHERE order_id = ? AND status IN ('RECEIVED','APPROVED')`)
      .bind(nowIso(), order.order_id).run();
  }
  return json({ ok: true });
}

// ---------- GET /orders/lookup ----------

// 주문번호 + 연락처 확인. 틀린 횟수는 IP 와 주문번호 양쪽으로 센다 — IP 를 바꿔 가며 한 주문의 연락처를 맞혀 보지 못하게.
async function verifyOrderOwner(env, request, orderId, phone) {
  const idOk = typeof orderId === "string" && /^GOF-\d{6}-[A-Z0-9]{6}$/.test(orderId);
  const keys = [clientIp(request)];
  if (idOk) keys.push("order:" + orderId);
  const tries = [];
  for (const k of keys) {
    const a = await attempt(env, k, LOOKUP_MAX_FAILS, LOOKUP_BLOCK_MIN);
    if (a.blocked) return { error: json({ error: "TOO_MANY_ATTEMPTS", until: a.until }, 429) };
    tries.push(a);
  }

  const order = idOk ? await env.DB.prepare(`SELECT * FROM orders WHERE order_id = ?`).bind(orderId).first() : null;
  const buyer = order ? JSON.parse(order.buyer_json) : null;
  if (!order || !buyer || buyer.phone !== digits(phone)) {
    let until = null;
    for (let i = 0; i < keys.length; i++) until = (await failedAttempt(env, keys[i], tries[i], LOOKUP_MAX_FAILS, LOOKUP_BLOCK_MIN)) || until;
    return { error: json({ error: "ORDER_NOT_FOUND", blockedUntil: until }, 404) };
  }
  for (const k of keys) await clearAttempts(env, k);
  return { order, buyer };
}

function returnableInfo(order) {
  if (!["PAID", "SHIPPED"].includes(order.status) || !order.approved_at) return { returnable: false, reason: "NOT_PAID" };
  const days = (Date.now() - new Date(order.approved_at).getTime()) / 86400000;
  if (days > RETURN_WINDOW_DAYS) return { returnable: false, reason: "WINDOW_EXPIRED" };
  return { returnable: true };
}

async function lookupOrder(request, env, url) {
  const v = await verifyOrderOwner(env, request, url.searchParams.get("orderId"), url.searchParams.get("phone"));
  if (v.error) return v.error;
  const { order } = v;
  const existing = await env.DB.prepare(`SELECT return_id, status, created_at FROM returns WHERE order_id = ? ORDER BY created_at DESC LIMIT 1`).bind(order.order_id).first();
  const info = returnableInfo(order);
  let pay = null, shipping = null;
  try { pay = order.payment_json ? JSON.parse(order.payment_json) : null; } catch (_) {}
  try { shipping = JSON.parse(order.shipping_json); } catch (_) {}
  const va = pay && pay.virtualAccount;
  return json({
    orderId: order.order_id,
    status: order.status,
    createdAt: order.created_at,
    approvedAt: order.approved_at,
    carrier: order.carrier || "",
    trackingNo: order.tracking_no || "",
    shippedAt: order.shipped_at || "",
    canceledAmount: canceledAmount(order.payment_json),
    shipping: shipping ? { zip: shipping.zip, addr1: shipping.addr1, addr2: shipping.addr2 || "" } : null,
    virtualAccount: order.status === "WAITING_DEPOSIT" && va ? { bank: va.bank || va.bankCode || "", accountNumber: va.accountNumber || "", dueDate: va.dueDate || "" } : null,
    method: order.method,
    amount: order.amount,
    items: JSON.parse(order.items_json),
    needsRefundAccount: ["가상계좌", "계좌이체"].includes(order.method),
    returnable: info.returnable && !existing,
    reason: existing ? "ALREADY_REQUESTED" : info.reason,
    existingReturn: existing || null,
    returnShippingFee: RETURN_SHIPPING_FEE,
  });
}

// ---------- POST /returns ----------

async function createReturn(request, env, ctx) {
  const body = await readJson(request);
  if (!body) return json({ error: "BAD_JSON" }, 400);
  const v = await verifyOrderOwner(env, request, body.orderId, body.phone);
  if (v.error) return v.error;
  const { order, buyer } = v;

  const info = returnableInfo(order);
  if (!info.returnable) return json({ error: info.reason }, 409);
  const existing = await env.DB.prepare(`SELECT return_id FROM returns WHERE order_id = ? LIMIT 1`).bind(order.order_id).first();
  if (existing) return json({ error: "ALREADY_REQUESTED", returnId: existing.return_id }, 409);

  if (!["RETURN", "EXCHANGE"].includes(body.type)) return json({ error: "BAD_TYPE" }, 400);
  if (!["CHANGE_OF_MIND", "DEFECT", "WRONG_ITEM"].includes(body.reason)) return json({ error: "BAD_REASON" }, 400);

  const orderItems = JSON.parse(order.items_json);
  if (!Array.isArray(body.items) || body.items.length === 0) return json({ error: "NO_ITEMS" }, 400);
  const items = [];
  for (const sel of body.items) {
    const match = orderItems.find((it) => it.id === sel.id && it.color === sel.color && it.size === sel.size);
    const qty = Number(sel.qty);
    if (!match || !Number.isInteger(qty) || qty < 1 || qty > match.qty) return json({ error: "BAD_ITEM" }, 400);
    const line = { id: match.id, name: match.name, color: match.color, size: match.size, qty, unitPrice: match.unitPrice };
    if (body.type === "EXCHANGE") {
      if (typeof sel.exchangeSize !== "string" || !/^[A-Za-z0-9]{1,6}$/.test(sel.exchangeSize)) return json({ error: "BAD_EXCHANGE_SIZE" }, 400);
      line.exchangeSize = sel.exchangeSize;
    }
    items.push(line);
  }

  const needsAccount = ["가상계좌", "계좌이체"].includes(order.method) && body.type === "RETURN";
  let refundAccount = null;
  if (needsAccount) {
    const a = body.refundAccount || {};
    if (!a.bank || !a.number || !a.holder || String(a.number).length > 30 || String(a.bank).length > 30 || String(a.holder).length > 30) {
      return json({ error: "REFUND_ACCOUNT_REQUIRED" }, 400);
    }
    refundAccount = { bank: String(a.bank).trim(), number: digits(a.number), holder: String(a.holder).trim() };
  }
  const detail = typeof body.detail === "string" ? body.detail.trim().slice(0, 1000) : "";

  let returnId;
  for (let i = 0; i < 5; i++) {
    returnId = `RT-${yymmdd()}-${randomCode(4)}`;
    try {
      await env.DB.prepare(
        `INSERT INTO returns (return_id, order_id, type, reason, items_json, detail, refund_account_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'RECEIVED')`
      ).bind(returnId, order.order_id, body.type, body.reason, JSON.stringify(items), detail, refundAccount ? JSON.stringify(refundAccount) : null).run();
      break;
    } catch (e) { if (i === 4) throw e; }
  }

  const ret = { return_id: returnId, type: body.type, reason: body.reason, items_json: JSON.stringify(items), detail, refund_account_json: refundAccount ? JSON.stringify(refundAccount) : null };
  ctx.waitUntil(notifyReturnReceived(env, ret, order, buyer));
  return json({ ok: true, returnId });
}
