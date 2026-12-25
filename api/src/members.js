// api/src/members.js — 회원 (카카오 · 구글 로그인), 쿠폰, 적립금.
// 로그인 : 사이트와 API 의 도메인이 달라 쿠키가 막히므로, 로그인 토큰을 브라우저가 보관하고 Authorization: Bearer 로 보낸다.
//          서버에는 토큰의 해시만 둔다(member_sessions). 비밀번호는 없다.
// 할인 : 주문을 만들 때 쿠폰·적립금을 그 주문 몫으로 잡아 두고, 결제가 끝나지 않으면 풀어 준다.
//        서버가 계산한 금액만 쓰며 클라이언트가 보낸 할인 금액은 받지 않는다.

import { json, readJson, nowIso, digits, clientIp, kstDate, rateLimited } from "./util.js";
import { sha256Hex, newToken } from "./auth.js";

const SESSION_DAYS = 30;
const TICKET_MIN = 10;
const STALE_READY_MIN = 30;      // 결제하지 않고 둔 주문이 잡고 있는 쿠폰·적립금을 풀어 주는 시간
const MIN_PAY = 100;             // 할인 뒤에도 남아야 하는 최소 결제 금액
const AUTH_PER_WINDOW = 30;
const REAL_ORDERS = `('PAID','WAITING_DEPOSIT','SHIPPED','CANCELED')`;
const NO_STORE = { "Cache-Control": "no-store" };
const out = (body, status = 200) => json(body, status, NO_STORE);
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch (_) { return d; } };

const PROVIDERS = {
  kakao: {
    col: "kakao_id", label: "카카오",
    ready: (env) => !!env.KAKAO_REST_API_KEY,
    authUrl: (env, redirect, state) => "https://kauth.kakao.com/oauth/authorize?" + new URLSearchParams({
      response_type: "code", client_id: env.KAKAO_REST_API_KEY, redirect_uri: redirect, state }),
    async profile(env, code, redirect) {
      const body = new URLSearchParams({ grant_type: "authorization_code", client_id: env.KAKAO_REST_API_KEY, redirect_uri: redirect, code });
      if (env.KAKAO_CLIENT_SECRET) body.set("client_secret", env.KAKAO_CLIENT_SECRET);
      const t = await fetch("https://kauth.kakao.com/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" }, body });
      const tok = await t.json().catch(() => ({}));
      if (!t.ok || !tok.access_token) return null;
      const u = await fetch("https://kapi.kakao.com/v2/user/me", { headers: { Authorization: "Bearer " + tok.access_token } });
      const me = await u.json().catch(() => ({}));
      if (!u.ok || !me.id) return null;
      const acc = me.kakao_account || {};
      return {
        id: String(me.id), name: String((acc.profile && acc.profile.nickname) || acc.name || "").slice(0, 40),
        email: acc.is_email_valid && acc.is_email_verified && acc.email ? String(acc.email) : "",
        phone: acc.phone_number ? digits(String(acc.phone_number).replace(/^\+82\s?/, "0")) : "",
      };
    },
  },
  google: {
    col: "google_id", label: "구글",
    ready: (env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    authUrl: (env, redirect, state) => "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
      response_type: "code", client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect, state, scope: "openid email profile", prompt: "select_account" }),
    async profile(env, code, redirect) {
      const t = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirect, code }),
      });
      const tok = await t.json().catch(() => ({}));
      if (!t.ok || !tok.access_token) return null;
      const u = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: "Bearer " + tok.access_token } });
      const me = await u.json().catch(() => ({}));
      if (!u.ok || !me.sub) return null;
      return { id: String(me.sub), name: String(me.name || "").slice(0, 40), email: me.email_verified && me.email ? String(me.email) : "", phone: "" };
    },
  },
};

// ---------- 설정 (관리자가 고치는 혜택) ----------

export const DEFAULT_BENEFITS = { pointRate: 1, pointMinUse: 1000, signupPoints: 0, signupCouponId: 0 };

export async function loadBenefits(env) {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'member'`).first();
  const b = { ...DEFAULT_BENEFITS, ...parse(row && row.value, {}) };
  const int = (v, max) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));
  return { pointRate: Math.min(20, Math.max(0, Number(b.pointRate) || 0)), pointMinUse: int(b.pointMinUse, 1000000), signupPoints: int(b.signupPoints, 1000000), signupCouponId: int(b.signupCouponId, 1e9) };
}

// ---------- 세션 ----------

export async function memberOf(request, env) {
  const m = /^Bearer ([A-Za-z0-9_-]{20,})$/.exec(request.headers.get("Authorization") || "");
  if (!m) return null;
  const row = await env.DB.prepare(
    `SELECT mb.*, s.expires_at AS session_expires FROM member_sessions s JOIN members mb ON mb.id = s.member_id WHERE s.token_hash = ?`
  ).bind(await sha256Hex(m[1])).first();
  if (!row || row.status !== "ACTIVE" || new Date(row.session_expires) <= new Date()) return null;
  return row;
}

async function startSession(env, memberId) {
  const token = newToken();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM member_sessions WHERE expires_at < ?`).bind(nowIso()),
    env.DB.prepare(`INSERT INTO member_sessions (token_hash, member_id, expires_at) VALUES (?, ?, ?)`)
      .bind(await sha256Hex(token), memberId, new Date(Date.now() + SESSION_DAYS * 86400000).toISOString()),
    env.DB.prepare(`UPDATE members SET last_login_at = ? WHERE id = ?`).bind(nowIso(), memberId),
  ]);
  return token;
}

async function putTicket(env, kind, payload) {
  const token = newToken();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM auth_tickets WHERE expires_at < ?`).bind(nowIso()),
    env.DB.prepare(`INSERT INTO auth_tickets (token_hash, kind, payload, expires_at) VALUES (?, ?, ?, ?)`)
      .bind(await sha256Hex(token), kind, JSON.stringify(payload), new Date(Date.now() + TICKET_MIN * 60000).toISOString()),
  ]);
  return token;
}

// 한 번만 쓸 수 있다 (읽으면서 지운다). peek 이면 지우지 않는다.
async function takeTicket(env, kind, token, peek) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  const hash = await sha256Hex(token);
  const row = await env.DB.prepare(`SELECT payload, expires_at FROM auth_tickets WHERE token_hash = ? AND kind = ?`).bind(hash, kind).first();
  if (!row || new Date(row.expires_at) <= new Date()) return null;
  if (!peek) {
    const del = await env.DB.prepare(`DELETE FROM auth_tickets WHERE token_hash = ?`).bind(hash).run();
    if (!del.meta || del.meta.changes !== 1) return null;
  }
  return parse(row.payload, null);
}

function publicMember(m) {
  return {
    id: m.id, name: m.name, phone: m.phone, email: m.email, zip: m.zip, addr1: m.addr1, addr2: m.addr2,
    marketing: !!m.marketing, points: m.points, kakao: !!m.kakao_id, google: !!m.google_id, createdAt: m.created_at,
  };
}

// ---------- 쿠폰 · 적립금 ----------

export function couponDiscount(c, subtotal) {
  if (subtotal < c.min_order) return 0;
  let d = c.kind === "PERCENT" ? Math.floor(subtotal * c.value / 100 / 10) * 10 : c.value;
  if (c.kind === "PERCENT" && c.max_discount > 0) d = Math.min(d, c.max_discount);
  return Math.max(0, Math.min(d, subtotal));
}

export function couponText(c) {
  const head = c.kind === "PERCENT" ? `${c.value}% 할인${c.max_discount > 0 ? ` (최대 ${c.max_discount.toLocaleString("ko-KR")}원)` : ""}` : `${c.value.toLocaleString("ko-KR")}원 할인`;
  return head + (c.min_order > 0 ? ` · ${c.min_order.toLocaleString("ko-KR")}원 이상 구매 시` : "");
}

async function memberCoupons(env, memberId) {
  const { results } = await env.DB.prepare(
    `SELECT mc.id, mc.issued_at, mc.expires_at, mc.used_order_id, mc.used_at, c.name, c.kind, c.value, c.min_order, c.max_discount
     FROM member_coupons mc JOIN coupons c ON c.id = mc.coupon_id WHERE mc.member_id = ? ORDER BY mc.id DESC LIMIT 100`
  ).bind(memberId).all();
  const today = kstDate();
  return (results || []).map((r) => ({
    id: r.id, name: r.name, text: couponText(r), kind: r.kind, value: r.value, minOrder: r.min_order, maxDiscount: r.max_discount,
    issuedAt: r.issued_at, expiresAt: r.expires_at || "", usedOrderId: r.used_order_id || "",
    state: r.used_order_id ? "USED" : r.expires_at && r.expires_at < today ? "EXPIRED" : "USABLE",
  }));
}

export async function issueCoupon(env, memberId, coupon) {
  const expires = coupon.valid_days > 0 ? kstDate(Date.now() + coupon.valid_days * 86400000) : null;
  await env.DB.prepare(`INSERT INTO member_coupons (member_id, coupon_id, expires_at) VALUES (?, ?, ?)`).bind(memberId, coupon.id, expires).run();
}

// 적립금 더하기·빼기. 빼는 경우 잔액이 모자라면 false (아무것도 바꾸지 않는다).
export async function addPoints(env, memberId, delta, reason, orderId) {
  if (!Number.isInteger(delta) || delta === 0) return true;
  const up = await env.DB.prepare(`UPDATE members SET points = points + ? WHERE id = ? AND points + ? >= 0`).bind(delta, memberId, delta).run();
  if (!up.meta || up.meta.changes !== 1) return false;
  await env.DB.prepare(`INSERT INTO point_log (member_id, delta, reason, order_id) VALUES (?, ?, ?, ?)`).bind(memberId, delta, String(reason).slice(0, 80), orderId || null).run();
  return true;
}

/**
 * 주문서의 쿠폰·적립금 요청을 검증해 할인 내역을 만든다 (아직 아무것도 차감하지 않는다).
 * @returns {Promise<{ok:true, discount:object|null, amount:number} | {ok:false, error:string}>}
 */
export async function prepareDiscount(env, member, subtotal, body) {
  const couponId = body.memberCouponId == null || body.memberCouponId === "" ? 0 : Number(body.memberCouponId);
  const pointsUse = body.pointsUse == null || body.pointsUse === "" ? 0 : Number(body.pointsUse);
  if (!Number.isInteger(couponId) || couponId < 0 || !Number.isInteger(pointsUse) || pointsUse < 0) return { ok: false, error: "BAD_DISCOUNT" };
  if (!couponId && !pointsUse) return { ok: true, discount: null, amount: subtotal };

  let couponName = "", cd = 0;
  if (couponId) {
    const c = await env.DB.prepare(
      `SELECT mc.id, mc.expires_at, mc.used_order_id, c.name, c.kind, c.value, c.min_order, c.max_discount
       FROM member_coupons mc JOIN coupons c ON c.id = mc.coupon_id WHERE mc.id = ? AND mc.member_id = ?`
    ).bind(couponId, member.id).first();
    if (!c || c.used_order_id) return { ok: false, error: "COUPON_NOT_USABLE" };
    if (c.expires_at && c.expires_at < kstDate()) return { ok: false, error: "COUPON_EXPIRED" };
    if (subtotal < c.min_order) return { ok: false, error: "COUPON_MIN_ORDER" };
    cd = couponDiscount(c, subtotal);
    couponName = c.name;
  }
  if (pointsUse) {
    const b = await loadBenefits(env);
    if (pointsUse > member.points) return { ok: false, error: "POINTS_SHORT" };
    if (pointsUse < b.pointMinUse) return { ok: false, error: "POINTS_MIN_USE" };
  }
  const amount = subtotal - cd - pointsUse;
  if (amount < MIN_PAY) return { ok: false, error: "DISCOUNT_TOO_LARGE" };
  return { ok: true, amount, discount: { subtotal, memberCouponId: couponId || 0, couponName, couponDiscount: cd, pointsUsed: pointsUse } };
}

// 만든 주문 몫으로 쿠폰·적립금을 잡아 둔다. 그 사이 다른 주문이 먼저 썼으면 false.
export async function reserveDiscount(env, member, orderId, d) {
  if (!d) return { ok: true };
  if (d.memberCouponId) {
    const up = await env.DB.prepare(`UPDATE member_coupons SET used_order_id = ?, used_at = ? WHERE id = ? AND member_id = ? AND used_order_id IS NULL`)
      .bind(orderId, nowIso(), d.memberCouponId, member.id).run();
    if (!up.meta || up.meta.changes !== 1) return { ok: false, error: "COUPON_NOT_USABLE" };
  }
  if (d.pointsUsed) {
    if (!(await addPoints(env, member.id, -d.pointsUsed, "주문 결제에 사용", orderId))) {
      if (d.memberCouponId) await env.DB.prepare(`UPDATE member_coupons SET used_order_id = NULL, used_at = NULL WHERE id = ? AND used_order_id = ?`).bind(d.memberCouponId, orderId).run();
      return { ok: false, error: "POINTS_SHORT" };
    }
  }
  return { ok: true };
}

// 주문이 잡고 있던 쿠폰·적립금을 돌려준다. 두 번 불려도 한 번만 돌려준다.
export async function releaseDiscount(env, order, reason) {
  const d = parse(order.discount_json, null);
  if (!d || d.released || !order.member_id) return false;
  const mark = await env.DB.prepare(`UPDATE orders SET discount_json = ? WHERE order_id = ? AND discount_json = ?`)
    .bind(JSON.stringify({ ...d, released: true }), order.order_id, order.discount_json).run();
  if (!mark.meta || mark.meta.changes !== 1) return false;
  if (d.memberCouponId) await env.DB.prepare(`UPDATE member_coupons SET used_order_id = NULL, used_at = NULL WHERE id = ? AND used_order_id = ?`).bind(d.memberCouponId, order.order_id).run();
  if (d.pointsUsed) await addPoints(env, order.member_id, d.pointsUsed, reason, order.order_id);
  return true;
}

// 결제하지 않고 둔 주문의 쿠폰·적립금을 풀어 준다. minutes 가 0 이면 이 회원의 결제 전 주문 전부.
export async function releaseStale(env, memberId, minutes) {
  const cutoff = new Date(Date.now() - minutes * 60000).toISOString().replace("T", " ").slice(0, 19);
  const { results } = await env.DB.prepare(
    `SELECT order_id, member_id, discount_json FROM orders WHERE member_id = ? AND status = 'READY' AND discount_json IS NOT NULL AND created_at <= ?`
  ).bind(memberId, cutoff).all();
  for (const o of results || []) await releaseDiscount(env, o, "결제하지 않은 주문의 적립금 반환");
}

export function discountReleased(order) {
  const d = parse(order.discount_json, null);
  return !!(d && d.released);
}

// 결제가 끝난 주문 : 구매 적립 (한 주문에 한 번)
export async function onOrderPaid(env, order) {
  try {
    if (!order.member_id) return;
    const { pointRate } = await loadBenefits(env);
    const earn = Math.floor(order.amount * pointRate / 100);
    if (earn <= 0) return;
    const up = await env.DB.prepare(`UPDATE orders SET points_earned = ? WHERE order_id = ? AND points_earned = 0`).bind(earn, order.order_id).run();
    if (up.meta && up.meta.changes === 1) await addPoints(env, order.member_id, earn, "구매 적립", order.order_id);
  } catch (e) { console.log("[member] 적립 실패", order.order_id, e && e.message || e); }
}

// 전액 취소·결제 실패로 닫힌 주문 : 쓴 쿠폰·적립금을 돌려주고, 쌓였던 구매 적립은 거둔다 (부분 취소는 건드리지 않는다)
export async function onOrderClosed(env, order) {
  try {
    if (!order.member_id) return;
    const fresh = await env.DB.prepare(`SELECT order_id, member_id, discount_json, points_earned FROM orders WHERE order_id = ?`).bind(order.order_id).first();
    if (!fresh) return;
    await releaseDiscount(env, fresh, "주문 취소로 적립금 반환");
    if (fresh.points_earned > 0) {
      const up = await env.DB.prepare(`UPDATE orders SET points_earned = 0 WHERE order_id = ? AND points_earned = ?`).bind(fresh.order_id, fresh.points_earned).run();
      if (up.meta && up.meta.changes === 1) {
        const m = await env.DB.prepare(`SELECT points FROM members WHERE id = ?`).bind(fresh.member_id).first();
        const take = Math.min(fresh.points_earned, m ? m.points : 0);   // 이미 쓴 적립금은 0 아래로 내리지 않는다
        if (take > 0) await addPoints(env, fresh.member_id, -take, "주문 취소로 구매 적립 회수", fresh.order_id);
      }
    }
  } catch (e) { console.log("[member] 취소 처리 실패", order.order_id, e && e.message || e); }
}

// ---------- 로그인 (OAuth) ----------

function siteOrigin(env, wanted) {
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (wanted && (allowed.includes(wanted) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(wanted))) return wanted;
  return env.SITE_URL || allowed[0] || "";
}

const sameEmail = (a, b) => !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

const backToSite = (origin, hash) => Response.redirect(`${origin}/Shop/login.html#${hash}`, 302);

// 로컬 개발용 가짜 로그인 : .dev.vars 에 DEV_LOGIN=1 이고 localhost 로 띄운 서버에서만 동작
const devLoginOn = (env, url) => env.DEV_LOGIN === "1" && /^(localhost|127\.0\.0\.1)$/.test(url.hostname);

async function oauthStart(request, env, url, name) {
  if (await rateLimited(env, "auth", clientIp(request), AUTH_PER_WINDOW, false)) return new Response("잠시 후 다시 시도해 주세요.", { status: 429 });
  const origin = siteOrigin(env, url.searchParams.get("origin"));
  const p = PROVIDERS[name];
  if (name === "dev") {
    if (!devLoginOn(env, url)) return out({ error: "NOT_FOUND" }, 404);
    // &via=google 이면 구글로, &email= 은 제공자가 확인해 준 이메일로 친다 (계정 묶기 시험용)
    return finishLogin(env, origin, url.searchParams.get("via") === "google" ? "google" : "kakao", {
      id: "dev-" + (url.searchParams.get("as") || "1").replace(/[^a-z0-9]/gi, "").slice(0, 20), name: "시험 회원",
      email: (url.searchParams.get("email") || "").slice(0, 120), phone: "" });
  }
  if (!p || !p.ready(env)) return backToSite(origin, "error=NOT_READY");
  const state = await putTicket(env, "state", { provider: name, origin });
  return Response.redirect(p.authUrl(env, `${url.origin}/auth/${name}/callback`, state), 302);
}

async function oauthCallback(request, env, url, name) {
  const p = PROVIDERS[name];
  const st = await takeTicket(env, "state", url.searchParams.get("state"));
  const origin = siteOrigin(env, st && st.origin);
  if (!p || !st || st.provider !== name) return backToSite(origin, "error=EXPIRED");
  const code = url.searchParams.get("code");
  if (!code) return backToSite(origin, "error=CANCELED");
  const prof = await p.profile(env, code, `${url.origin}/auth/${name}/callback`);
  if (!prof) return backToSite(origin, "error=PROVIDER");
  return finishLogin(env, origin, name, prof);
}

// 이미 가입한 계정이면 로그인 교환권, 처음이면 가입 대기표를 사이트로 넘긴다 (주소의 # 뒤 — 서버 기록에 남지 않는다)
async function finishLogin(env, origin, provider, prof) {
  const col = PROVIDERS[provider].col;
  let m = await env.DB.prepare(`SELECT id, status, email, email_verified FROM members WHERE ${col} = ?`).bind(prof.id).first();
  if (m && m.status === "ACTIVE" && !m.email_verified && sameEmail(m.email, prof.email)) {
    // 회원이 적어 둔 이메일을 로그인 제공자가 본인 것으로 확인해 주었다
    await env.DB.prepare(`UPDATE members SET email_verified = 1 WHERE id = ?`).bind(m.id).run();
  }
  // 다른 로그인 수단으로 가입한 회원과 이메일이 같으면 같은 계정에 붙인다.
  // 그 회원의 이메일도 제공자가 확인해 준 것일 때만 — 회원이 직접 적은 이메일은 남의 것일 수 있다.
  if (!m && prof.email) {
    const same = await env.DB.prepare(
      `SELECT id, status FROM members WHERE email = ? COLLATE NOCASE AND email_verified = 1 AND status = 'ACTIVE' AND ${col} IS NULL ORDER BY id LIMIT 1`
    ).bind(prof.email).first();
    if (same) {
      const up = await env.DB.prepare(`UPDATE members SET ${col} = ? WHERE id = ? AND ${col} IS NULL AND email_verified = 1`).bind(prof.id, same.id).run();
      if (up.meta && up.meta.changes === 1) m = same;
    }
  }
  if (m && m.status === "ACTIVE") return backToSite(origin, "ticket=" + await putTicket(env, "login", { memberId: m.id }));
  return backToSite(origin, "join=" + await putTicket(env, "join", { provider, ...prof }));
}

async function exchange(request, env) {
  const body = await readJson(request);
  const t = await takeTicket(env, "login", body && body.ticket);
  if (!t) return out({ error: "EXPIRED" }, 400);
  const m = await env.DB.prepare(`SELECT * FROM members WHERE id = ? AND status = 'ACTIVE'`).bind(t.memberId).first();
  if (!m) return out({ error: "EXPIRED" }, 400);
  return out({ ok: true, token: await startSession(env, m.id), member: publicMember(m) });
}

async function joinInfo(request, env) {
  const body = await readJson(request);
  const t = await takeTicket(env, "join", body && body.ticket, true);
  if (!t) return out({ error: "EXPIRED" }, 400);
  const b = await loadBenefits(env);
  const c = b.signupCouponId ? await env.DB.prepare(`SELECT name, kind, value, min_order, max_discount FROM coupons WHERE id = ? AND status = 'ACTIVE'`).bind(b.signupCouponId).first() : null;
  return out({ ok: true, provider: PROVIDERS[t.provider].label, name: t.name, email: t.email, phone: t.phone,
    benefits: { pointRate: b.pointRate, signupPoints: b.signupPoints, signupCoupon: c ? `${c.name} (${couponText(c)})` : "" } });
}

async function join(request, env) {
  if (await rateLimited(env, "join", clientIp(request), 10, false)) return out({ error: "TOO_MANY_REQUESTS" }, 429);
  const body = await readJson(request);
  if (!body) return out({ error: "BAD_JSON" }, 400);
  const name = String(body.name || "").trim(), phone = digits(body.phone), email = String(body.email || "").trim();
  if (name.length < 1 || name.length > 40) return out({ error: "BAD_PROFILE", field: "name" }, 400);
  if (!/^\d{9,11}$/.test(phone)) return out({ error: "BAD_PROFILE", field: "phone" }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return out({ error: "BAD_PROFILE", field: "email" }, 400);
  if (body.agreeTerms !== true || body.agreePrivacy !== true || body.agreeAge !== true) return out({ error: "CONSENT_REQUIRED" }, 400);

  const t = await takeTicket(env, "join", body.ticket);
  if (!t || !PROVIDERS[t.provider]) return out({ error: "EXPIRED" }, 400);
  const col = PROVIDERS[t.provider].col;
  const marketing = body.marketing === true ? 1 : 0;
  let id;
  try {
    const ins = await env.DB.prepare(
      `INSERT INTO members (${col}, name, phone, email, email_verified, marketing, marketing_at, unsub_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
    ).bind(t.id, name, phone, email, sameEmail(email, t.email) ? 1 : 0, marketing, nowIso(), newToken()).first();
    id = ins.id;
  } catch (e) {
    return out({ error: "ALREADY_JOINED" }, 409);   // 같은 계정으로 두 번 누른 경우
  }
  // 가입 혜택
  const b = await loadBenefits(env);
  if (b.signupPoints > 0) await addPoints(env, id, b.signupPoints, "가입 축하 적립금");
  if (b.signupCouponId) {
    const c = await env.DB.prepare(`SELECT * FROM coupons WHERE id = ? AND status = 'ACTIVE'`).bind(b.signupCouponId).first();
    if (c) await issueCoupon(env, id, c);
  }
  const m = await env.DB.prepare(`SELECT * FROM members WHERE id = ?`).bind(id).first();
  return out({ ok: true, token: await startSession(env, id), member: publicMember(m) });
}

// ---------- 내 정보 ----------

async function meFull(env, m) {
  await releaseStale(env, m.id, STALE_READY_MIN);
  const fresh = await env.DB.prepare(`SELECT * FROM members WHERE id = ?`).bind(m.id).first();
  const b = await loadBenefits(env);
  return out({ member: publicMember(fresh), coupons: await memberCoupons(env, m.id), benefits: { pointRate: b.pointRate, pointMinUse: b.pointMinUse, minPay: MIN_PAY } });
}

async function updateMe(request, env, m) {
  const body = await readJson(request);
  if (!body) return out({ error: "BAD_JSON" }, 400);
  const name = String(body.name ?? m.name).trim(), phone = digits(body.phone ?? m.phone), email = String(body.email ?? m.email).trim();
  const zip = String(body.zip ?? m.zip).trim(), addr1 = String(body.addr1 ?? m.addr1).trim(), addr2 = String(body.addr2 ?? m.addr2).trim();
  if (name.length < 1 || name.length > 40) return out({ error: "BAD_PROFILE", field: "name" }, 400);
  if (!/^\d{9,11}$/.test(phone)) return out({ error: "BAD_PROFILE", field: "phone" }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return out({ error: "BAD_PROFILE", field: "email" }, 400);
  if ((zip && !/^\d{5}$/.test(zip)) || addr1.length > 200 || addr2.length > 200) return out({ error: "BAD_PROFILE", field: "zip" }, 400);
  const marketing = body.marketing == null ? m.marketing : body.marketing === true ? 1 : 0;
  // 이메일을 바꾸면 확인된 이메일이 아니게 된다 (같은 이메일의 다른 로그인 수단이 이 계정에 붙지 않는다)
  const verified = sameEmail(email, m.email) ? (m.email_verified ? 1 : 0) : 0;
  await env.DB.prepare(`UPDATE members SET name = ?, phone = ?, email = ?, email_verified = ?, zip = ?, addr1 = ?, addr2 = ?, marketing = ?, marketing_at = CASE WHEN marketing <> ? THEN ? ELSE marketing_at END WHERE id = ?`)
    .bind(name, phone, email, verified, zip, addr1, addr2, marketing, marketing, nowIso(), m.id).run();
  const fresh = await env.DB.prepare(`SELECT * FROM members WHERE id = ?`).bind(m.id).first();
  return out({ ok: true, member: publicMember(fresh) });
}

async function myOrders(env, m) {
  const { results } = await env.DB.prepare(
    `SELECT order_id, status, amount, method, approved_at, created_at, items_json, carrier, tracking_no, shipped_at, discount_json, points_earned
     FROM orders WHERE member_id = ? AND status IN ${REAL_ORDERS} ORDER BY created_at DESC LIMIT 50`
  ).bind(m.id).all();
  return out({ orders: (results || []).map((o) => {
    const d = parse(o.discount_json, null);
    return {
      orderId: o.order_id, status: o.status, amount: o.amount, method: o.method || "", approvedAt: o.approved_at || "", createdAt: o.created_at,
      items: parse(o.items_json, []), carrier: o.carrier || "", trackingNo: o.tracking_no || "", shippedAt: o.shipped_at || "",
      couponDiscount: d ? d.couponDiscount : 0, pointsUsed: d ? d.pointsUsed : 0, pointsEarned: o.points_earned || 0,
    };
  }) });
}

async function myPoints(env, m) {
  const { results } = await env.DB.prepare(`SELECT delta, reason, order_id, at FROM point_log WHERE member_id = ? ORDER BY id DESC LIMIT 100`).bind(m.id).all();
  return out({ points: m.points, log: (results || []).map((r) => ({ delta: r.delta, reason: r.reason, orderId: r.order_id || "", at: r.at })) });
}

// 쿠폰 코드 등록 (한 회원이 같은 쿠폰을 한 번만)
async function registerCoupon(request, env, m) {
  if (await rateLimited(env, "coupon", clientIp(request), 20, false)) return out({ error: "TOO_MANY_REQUESTS" }, 429);
  const body = await readJson(request);
  const code = String(body && body.code || "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,30}$/.test(code)) return out({ error: "BAD_CODE" }, 400);
  const c = await env.DB.prepare(`SELECT * FROM coupons WHERE code = ? AND status = 'ACTIVE'`).bind(code).first();
  if (!c) return out({ error: "BAD_CODE" }, 404);
  const had = await env.DB.prepare(`SELECT id FROM member_coupons WHERE member_id = ? AND coupon_id = ? LIMIT 1`).bind(m.id, c.id).first();
  if (had) return out({ error: "ALREADY_HAVE" }, 409);
  await issueCoupon(env, m.id, c);
  return out({ ok: true, coupons: await memberCoupons(env, m.id) });
}

async function withdraw(request, env, m) {
  const body = await readJson(request);
  if (!body || body.confirm !== true) return out({ error: "CONFIRM_REQUIRED" }, 400);
  await releaseStale(env, m.id, 0);
  // 카카오 쪽 연결도 끊는다 (관리자 키가 등록된 경우). 실패해도 탈퇴는 진행.
  if (m.kakao_id && env.KAKAO_ADMIN_KEY && !m.kakao_id.startsWith("dev-")) {
    try {
      await fetch("https://kapi.kakao.com/v1/user/unlink", {
        method: "POST", headers: { Authorization: "KakaoAK " + env.KAKAO_ADMIN_KEY, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ target_id_type: "user_id", target_id: m.kakao_id }),
      });
    } catch (e) { console.log("[member] 카카오 연결 해제 실패", e && e.message || e); }
  }
  // 개인정보는 지우고, 주문 기록(법정 보관)은 orders 에 그대로 둔다
  await env.DB.batch([
    env.DB.prepare(`UPDATE members SET status = 'WITHDRAWN', kakao_id = NULL, google_id = NULL, name = '탈퇴 회원', phone = '', email = '', email_verified = 0, zip = '', addr1 = '', addr2 = '',
      marketing = 0, points = 0, admin_memo = '', withdrawn_at = ? WHERE id = ?`).bind(nowIso(), m.id),
    env.DB.prepare(`DELETE FROM member_sessions WHERE member_id = ?`).bind(m.id),
    env.DB.prepare(`DELETE FROM member_coupons WHERE member_id = ? AND used_order_id IS NULL`).bind(m.id),
  ]);
  return out({ ok: true });
}

// 광고 메일의 수신 거부 링크 — 로그인 없이 한 번 누르면 끝나야 한다
async function unsubscribe(env, url) {
  const id = Number(url.searchParams.get("m")), t = url.searchParams.get("t") || "";
  let done = false;
  if (Number.isInteger(id) && /^[A-Za-z0-9_-]{20,}$/.test(t)) {
    const up = await env.DB.prepare(`UPDATE members SET marketing = 0, marketing_at = ? WHERE id = ? AND unsub_token = ?`).bind(nowIso(), id, t).run();
    done = !!(up.meta && up.meta.changes === 1);
  }
  const msg = done ? "광고성 정보 수신을 거부했습니다. 주문·배송 안내 메일은 계속 발송됩니다." : "링크가 올바르지 않습니다. 마이페이지에서 수신 설정을 바꿀 수 있습니다.";
  return new Response(`<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>수신 거부 | Graphics Overfit</title></head><body><p>${msg}</p></body></html>`,
    { status: done ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", ...NO_STORE, "Content-Security-Policy": "default-src 'none'" } });
}

// ---------- 라우터 ----------

export function isMemberPath(pathname) {
  return pathname.startsWith("/auth/") || pathname === "/me" || pathname.startsWith("/me/") || pathname === "/unsubscribe";
}

export async function handleMember(request, env, ctx, url) {
  const path = url.pathname, method = request.method;
  let mt;
  if (method === "GET" && path === "/unsubscribe") return unsubscribe(env, url);
  if (method === "GET" && path === "/auth/config") {
    return out({ kakao: PROVIDERS.kakao.ready(env), google: PROVIDERS.google.ready(env), dev: devLoginOn(env, url) });
  }
  if (method === "GET" && (mt = /^\/auth\/(kakao|google|dev)\/start$/.exec(path))) return oauthStart(request, env, url, mt[1]);
  if (method === "GET" && (mt = /^\/auth\/(kakao|google)\/callback$/.exec(path))) return oauthCallback(request, env, url, mt[1]);
  if (method === "POST" && path === "/auth/exchange") return exchange(request, env);
  if (method === "POST" && path === "/auth/join-info") return joinInfo(request, env);
  if (method === "POST" && path === "/auth/join") return join(request, env);

  const m = await memberOf(request, env);
  if (method === "POST" && path === "/auth/logout") {
    const b = /^Bearer (.+)$/.exec(request.headers.get("Authorization") || "");
    if (b) await env.DB.prepare(`DELETE FROM member_sessions WHERE token_hash = ?`).bind(await sha256Hex(b[1])).run();
    return out({ ok: true });
  }
  if (!m) return out({ error: "UNAUTHORIZED" }, 401);
  if (method === "GET" && path === "/me") return meFull(env, m);
  if (method === "POST" && path === "/me") return updateMe(request, env, m);
  if (method === "GET" && path === "/me/orders") return myOrders(env, m);
  if (method === "GET" && path === "/me/points") return myPoints(env, m);
  if (method === "POST" && path === "/me/coupons") return registerCoupon(request, env, m);
  if (method === "POST" && path === "/me/withdraw") return withdraw(request, env, m);
  return out({ error: "NOT_FOUND" }, 404);
}
