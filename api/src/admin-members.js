// api/src/admin-members.js — 관리자 API 중 회원·쿠폰·혜택·광고 메일 (/admin/api/members, /coupons, /benefits, /campaigns).
// 로그인·출처 확인은 admin.js 의 handleAdmin 이 끝낸 뒤 불린다.

import { readJson, nowIso, kstDate } from "./util.js";
import { loadBenefits, addPoints, issueCoupon, couponText } from "./members.js";
import { sendBatch } from "./notify.js";

const PAGE = 50;
const MAX_RECIPIENTS = 300;      // 한 번에 보내는 광고 메일 수 (Resend 묶음 100통 × 3)
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch (_) { return d; } };
const intIn = (v, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };

const memberRow = (m) => ({
  id: m.id, name: m.name, phone: m.phone, email: m.email, kakao: !!m.kakao_id, google: !!m.google_id, marketing: !!m.marketing,
  points: m.points, status: m.status, createdAt: m.created_at, lastLoginAt: m.last_login_at || "",
  orders: m.order_count || 0, spent: m.spent || 0,
});

const couponRow = (c) => ({
  id: c.id, name: c.name, kind: c.kind, value: c.value, minOrder: c.min_order, maxDiscount: c.max_discount, validDays: c.valid_days,
  code: c.code || "", status: c.status, createdAt: c.created_at, text: couponText(c), issued: c.issued || 0, used: c.used || 0,
});

export async function handleAdminMembers(request, env, me, path, method, { out, log }) {
  let m;

  // ----- 회원 -----
  if (method === "GET" && path === "/members") {
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") || "").trim().slice(0, 60);
    const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
    const where = [`mb.status = 'ACTIVE'`], args = [];
    if (url.searchParams.get("filter") === "marketing") where.push(`mb.marketing = 1`);
    if (q) { where.push(`(mb.name LIKE ? OR mb.email LIKE ? OR mb.phone LIKE ?)`); const like = `%${q.replace(/[%_]/g, "")}%`; args.push(like, like, `%${q.replace(/\D/g, "") || "\u0000"}%`); }
    const w = where.join(" AND ");
    const total = await env.DB.prepare(`SELECT COUNT(*) AS n, SUM(marketing) AS mk FROM members mb WHERE ${w}`).bind(...args).first();
    const { results } = await env.DB.prepare(
      `SELECT mb.*, (SELECT COUNT(*) FROM orders o WHERE o.member_id = mb.id AND o.status IN ('PAID','SHIPPED')) AS order_count,
              (SELECT COALESCE(SUM(o.amount), 0) FROM orders o WHERE o.member_id = mb.id AND o.status IN ('PAID','SHIPPED')) AS spent
       FROM members mb WHERE ${w} ORDER BY mb.id DESC LIMIT ? OFFSET ?`
    ).bind(...args, PAGE, (page - 1) * PAGE).all();
    return out({ members: (results || []).map(memberRow), total: total.n || 0, marketing: total.mk || 0, page, pageSize: PAGE });
  }

  if ((m = /^\/members\/(\d{1,9})$/.exec(path)) && method === "GET") {
    const id = Number(m[1]);
    const mb = await env.DB.prepare(
      `SELECT mb.*, (SELECT COUNT(*) FROM orders o WHERE o.member_id = mb.id AND o.status IN ('PAID','SHIPPED')) AS order_count,
              (SELECT COALESCE(SUM(o.amount), 0) FROM orders o WHERE o.member_id = mb.id AND o.status IN ('PAID','SHIPPED')) AS spent
       FROM members mb WHERE mb.id = ?`).bind(id).first();
    if (!mb) return out({ error: "NOT_FOUND" }, 404);
    const [orders, coupons, points] = await Promise.all([
      env.DB.prepare(`SELECT order_id, status, amount, created_at, discount_json, points_earned FROM orders WHERE member_id = ? AND status IN ('PAID','WAITING_DEPOSIT','SHIPPED','CANCELED') ORDER BY created_at DESC LIMIT 30`).bind(id).all(),
      env.DB.prepare(`SELECT mc.id, mc.issued_at, mc.expires_at, mc.used_order_id, c.name, c.kind, c.value, c.min_order, c.max_discount FROM member_coupons mc JOIN coupons c ON c.id = mc.coupon_id WHERE mc.member_id = ? ORDER BY mc.id DESC LIMIT 50`).bind(id).all(),
      env.DB.prepare(`SELECT delta, reason, order_id, at FROM point_log WHERE member_id = ? ORDER BY id DESC LIMIT 50`).bind(id).all(),
    ]);
    const today = kstDate();
    return out({
      member: { ...memberRow(mb), zip: mb.zip, addr1: mb.addr1, addr2: mb.addr2, memo: mb.admin_memo, marketingAt: mb.marketing_at || "" },
      orders: (orders.results || []).map((o) => { const d = parse(o.discount_json, null); return { orderId: o.order_id, status: o.status, amount: o.amount, createdAt: o.created_at, couponDiscount: d ? d.couponDiscount : 0, pointsUsed: d ? d.pointsUsed : 0, pointsEarned: o.points_earned || 0 }; }),
      coupons: (coupons.results || []).map((c) => ({ id: c.id, name: c.name, text: couponText(c), issuedAt: c.issued_at, expiresAt: c.expires_at || "", state: c.used_order_id ? "USED" : c.expires_at && c.expires_at < today ? "EXPIRED" : "USABLE", usedOrderId: c.used_order_id || "" })),
      points: (points.results || []).map((r) => ({ delta: r.delta, reason: r.reason, orderId: r.order_id || "", at: r.at })),
    });
  }

  if ((m = /^\/members\/(\d{1,9})\/(points|memo|coupon)$/.exec(path)) && method === "POST") {
    const id = Number(m[1]);
    const body = await readJson(request);
    if (!body) return out({ error: "BAD_JSON" }, 400);
    const mb = await env.DB.prepare(`SELECT id FROM members WHERE id = ? AND status = 'ACTIVE'`).bind(id).first();
    if (!mb) return out({ error: "NOT_FOUND" }, 404);
    if (m[2] === "points") {
      const delta = intIn(body.delta, -1000000, 1000000), reason = String(body.reason || "").trim().slice(0, 60);
      if (!delta) return out({ error: "BAD_POINTS" }, 400);
      if (!reason) return out({ error: "REASON_REQUIRED" }, 400);
      if (!(await addPoints(env, id, delta, reason))) return out({ error: "POINTS_SHORT" }, 409);
      await log(env, me.email, "member.points", id, { delta, reason });
      return out({ ok: true });
    }
    if (m[2] === "memo") {
      await env.DB.prepare(`UPDATE members SET admin_memo = ? WHERE id = ?`).bind(String(body.memo || "").slice(0, 1000), id).run();
      await log(env, me.email, "member.memo", id, "");
      return out({ ok: true });
    }
    const c = await env.DB.prepare(`SELECT * FROM coupons WHERE id = ? AND status = 'ACTIVE'`).bind(Number(body.couponId) || 0).first();
    if (!c) return out({ error: "COUPON_NOT_FOUND" }, 404);
    await issueCoupon(env, id, c);
    await log(env, me.email, "coupon.issue", c.id, { member: id });
    return out({ ok: true });
  }

  // ----- 쿠폰 -----
  if (method === "GET" && path === "/coupons") {
    const { results } = await env.DB.prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM member_coupons mc WHERE mc.coupon_id = c.id) AS issued,
              (SELECT COUNT(*) FROM member_coupons mc JOIN orders o ON o.order_id = mc.used_order_id WHERE mc.coupon_id = c.id AND o.status IN ('PAID','SHIPPED')) AS used
       FROM coupons c ORDER BY c.id DESC LIMIT 200`).all();
    const counts = await env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(marketing), 0) AS mk FROM members WHERE status = 'ACTIVE'`).first();
    return out({ coupons: (results || []).map(couponRow), members: counts.n || 0, marketing: counts.mk || 0 });
  }

  if (method === "POST" && path === "/coupons") {
    const b = await readJson(request);
    if (!b) return out({ error: "BAD_JSON" }, 400);
    const name = String(b.name || "").trim().slice(0, 40);
    const kind = b.kind === "PERCENT" ? "PERCENT" : b.kind === "AMOUNT" ? "AMOUNT" : "";
    const value = kind === "PERCENT" ? intIn(b.value, 1, 90) : intIn(b.value, 100, 1000000);
    const minOrder = intIn(b.minOrder ?? 0, 0, 10000000), maxDiscount = intIn(b.maxDiscount ?? 0, 0, 10000000), validDays = intIn(b.validDays ?? 0, 0, 3650);
    const code = String(b.code || "").trim().toUpperCase();
    if (!name) return out({ error: "BAD_COUPON", field: "name" }, 400);
    if (!kind || value == null) return out({ error: "BAD_COUPON", field: "value" }, 400);
    if (minOrder == null || maxDiscount == null || validDays == null) return out({ error: "BAD_COUPON", field: "minOrder" }, 400);
    if (code && !/^[A-Z0-9-]{4,30}$/.test(code)) return out({ error: "BAD_COUPON", field: "code" }, 400);
    try {
      const r = await env.DB.prepare(`INSERT INTO coupons (name, kind, value, min_order, max_discount, valid_days, code) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`)
        .bind(name, kind, value, minOrder, kind === "PERCENT" ? maxDiscount : 0, validDays, code || null).first();
      await log(env, me.email, "coupon.create", r.id, { name, kind, value, minOrder, maxDiscount, validDays, code });
      return out({ ok: true, id: r.id });
    } catch (e) { return out({ error: "CODE_TAKEN", field: "code" }, 409); }
  }

  if ((m = /^\/coupons\/(\d{1,9})\/(status|issue)$/.exec(path)) && method === "POST") {
    const id = Number(m[1]);
    const b = await readJson(request);
    if (!b) return out({ error: "BAD_JSON" }, 400);
    const c = await env.DB.prepare(`SELECT * FROM coupons WHERE id = ?`).bind(id).first();
    if (!c) return out({ error: "NOT_FOUND" }, 404);
    if (m[2] === "status") {
      const status = b.status === "OFF" ? "OFF" : "ACTIVE";
      await env.DB.prepare(`UPDATE coupons SET status = ? WHERE id = ?`).bind(status, id).run();
      await log(env, me.email, "coupon.status", id, status);
      return out({ ok: true });
    }
    if (c.status !== "ACTIVE") return out({ error: "COUPON_OFF" }, 409);
    if (b.target !== "all" && b.target !== "marketing") return out({ error: "BAD_TARGET" }, 400);
    // 한 문장으로 대상 회원 전부에게 발급 (이미 이 쿠폰을 안 쓴 채 갖고 있는 회원은 건너뛴다)
    const expires = c.valid_days > 0 ? kstDate(Date.now() + c.valid_days * 86400000) : null;
    const r = await env.DB.prepare(
      `INSERT INTO member_coupons (member_id, coupon_id, expires_at)
       SELECT mb.id, ?, ? FROM members mb WHERE mb.status = 'ACTIVE' ${b.target === "marketing" ? "AND mb.marketing = 1" : ""}
         AND NOT EXISTS (SELECT 1 FROM member_coupons mc WHERE mc.member_id = mb.id AND mc.coupon_id = ? AND mc.used_order_id IS NULL)`
    ).bind(id, expires, id).run();
    const n = r.meta ? r.meta.changes : 0;
    await log(env, me.email, "coupon.issue", id, { target: b.target, count: n });
    return out({ ok: true, issued: n });
  }

  // ----- 회원 혜택 설정 -----
  if (method === "GET" && path === "/benefits") return out({ benefits: await loadBenefits(env) });
  if (method === "PUT" && path === "/benefits") {
    const b = await readJson(request);
    if (!b) return out({ error: "BAD_JSON" }, 400);
    const rate = Number(b.pointRate);
    const v = { pointRate: Number.isFinite(rate) && rate >= 0 && rate <= 20 ? Math.round(rate * 10) / 10 : null,
      pointMinUse: intIn(b.pointMinUse, 0, 1000000), signupPoints: intIn(b.signupPoints, 0, 1000000), signupCouponId: intIn(b.signupCouponId ?? 0, 0, 1e9) };
    if (Object.values(v).some((x) => x == null)) return out({ error: "BAD_BENEFITS" }, 400);
    if (v.signupCouponId && !(await env.DB.prepare(`SELECT id FROM coupons WHERE id = ? AND status = 'ACTIVE'`).bind(v.signupCouponId).first())) return out({ error: "COUPON_NOT_FOUND" }, 400);
    await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('member', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(JSON.stringify(v)).run();
    await log(env, me.email, "benefits.save", "", v);
    return out({ ok: true, benefits: v });
  }

  // ----- 광고 메일 -----
  if (method === "GET" && path === "/campaigns") {
    const { results } = await env.DB.prepare(`SELECT id, subject, target_count, sent_count, by_email, at FROM campaigns ORDER BY id DESC LIMIT 30`).all();
    const c = await env.DB.prepare(`SELECT COUNT(*) AS n FROM members WHERE status = 'ACTIVE' AND marketing = 1 AND email <> ''`).first();
    return out({ campaigns: (results || []).map((r) => ({ id: r.id, subject: r.subject, target: r.target_count, sent: r.sent_count, by: r.by_email, at: r.at })),
      recipients: c.n || 0, max: MAX_RECIPIENTS, mailReady: !!env.RESEND_API_KEY });
  }

  if (method === "POST" && path === "/campaigns") {
    const b = await readJson(request);
    if (!b) return out({ error: "BAD_JSON" }, 400);
    const subject = String(b.subject || "").trim().replace(/^\(광고\)\s*/, "").slice(0, 100);
    const text = String(b.body || "").trim().slice(0, 5000);
    if (!subject || !text) return out({ error: "BAD_CAMPAIGN" }, 400);
    const apiOrigin = new URL(request.url).origin;
    const foot = (unsub) => `\n\n---\n본 메일은 광고성 정보 수신에 동의하신 회원께 보내 드립니다.\n보낸 곳 : 그래픽스오버핏 (${env.SITE_URL}) · 문의 : ${env.REPLY_TO}\n수신 거부 : ${unsub}\n`;
    const mail = (to, unsub) => ({ to, subject: `(광고) ${subject}`, text: text + foot(unsub), headers: { "List-Unsubscribe": `<${unsub}>` } });

    if (b.test === true) {
      const r = await sendBatch(env, [mail(me.email, `${env.SITE_URL}/Shop/mypage.html`)]);
      return out({ ok: true, test: true, sent: r.sent, skipped: !!r.skipped });
    }
    // 밤 9시 ~ 아침 8시(한국 시간)에는 광고를 보내지 않는다
    const hour = new Date(Date.now() + 9 * 3600000).getUTCHours();
    if (hour >= 21 || hour < 8) return out({ error: "NIGHT_BLOCKED" }, 409);
    const { results } = await env.DB.prepare(`SELECT id, email, unsub_token FROM members WHERE status = 'ACTIVE' AND marketing = 1 AND email <> '' ORDER BY id LIMIT ?`).bind(MAX_RECIPIENTS + 1).all();
    const list = results || [];
    if (list.length === 0) return out({ error: "NO_RECIPIENTS" }, 409);
    if (list.length > MAX_RECIPIENTS) return out({ error: "TOO_MANY_RECIPIENTS", max: MAX_RECIPIENTS }, 409);
    const r = await sendBatch(env, list.map((mb) => mail(mb.email, `${apiOrigin}/unsubscribe?m=${mb.id}&t=${mb.unsub_token}`)));
    await env.DB.prepare(`INSERT INTO campaigns (subject, body, target_count, sent_count, by_email, at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(subject, text, list.length, r.sent, me.email, nowIso()).run();
    await log(env, me.email, "campaign.send", "", { subject, target: list.length, sent: r.sent });
    return out({ ok: true, target: list.length, sent: r.sent, skipped: !!r.skipped });
  }

  return null;
}
