// api/src/stats.js — 방문 집계. 사이트의 모든 페이지가 POST /t 로 한 줄씩 보내고, 관리자 화면이 GET /admin/api/stats 로 읽는다.
// 쿠키를 쓰지 않는다. 하루 방문자는 (그날의 임의 값 + IP + 브라우저 정보)의 해시로만 구분하고, IP 자체는 저장하지 않는다.
// 그날의 임의 값은 날이 바뀌면 지우므로 지난 날의 해시는 누구의 것인지 되돌려 알 수 없다.

import { json, clientIp, kstDate, rateLimited } from "./util.js";
import { sha256Hex, newToken } from "./auth.js";
import { loadProducts } from "./catalog.js";
import { canceledAmount } from "./toss.js";

const EVENTS = ["pv", "view_item", "add_to_cart", "begin_checkout", "purchase", "global_click"];
const HITS_PER_WINDOW = 300;   // IP당 10분
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python|scrapy|facebookexternalhit|yeti|daum/i;
const PATH = /^\/(?:(?:en|ja)\/)?(?:[A-Za-z][A-Za-z ]{0,30}\/)?[A-Za-z0-9 _.-]{0,60}$/;
const HOST = /^[a-z0-9][a-z0-9.-]{1,60}$/;
const ID = /^[a-z0-9-]{1,60}$/;
const none = () => new Response(null, { status: 204 });

const BUMP = `INSERT INTO stats_daily (day, kind, key, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, kind, key) DO UPDATE SET n = n + 1`;

// 그날의 임의 값. 없으면 만들고, 지난 날의 값과 방문자 해시를 지운다.
async function saltOf(env, day) {
  const get = () => env.DB.prepare(`SELECT key FROM stats_daily WHERE day = ? AND kind = '_salt'`).bind(day).first();
  let row = await get();
  if (!row) {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO stats_daily (day, kind, key, n) SELECT ?, '_salt', ?, 0 WHERE NOT EXISTS (SELECT 1 FROM stats_daily WHERE day = ? AND kind = '_salt')`).bind(day, newToken(), day),
      env.DB.prepare(`DELETE FROM stats_daily WHERE kind = '_salt' AND day < ?`).bind(day),
      env.DB.prepare(`DELETE FROM stats_visitors WHERE day < ?`).bind(day),
    ]);
    row = await get();
  }
  return row ? row.key : "";
}

// POST /t — 본문은 text/plain 으로 온 JSON { e, p, l, r, d, id }. 받을 수 없는 요청은 조용히 버린다.
export async function trackHit(request, env, allowedOrigin) {
  if (!allowedOrigin) return none();
  const ua = request.headers.get("User-Agent") || "";
  if (!ua || BOT.test(ua)) return none();
  let b;
  try { const text = await request.text(); if (text.length > 600) return none(); b = JSON.parse(text); } catch (e) { return none(); }
  if (!b || !EVENTS.includes(b.e)) return none();
  const ip = clientIp(request);
  if (await rateLimited(env, "t", ip, HITS_PER_WINDOW)) return none();

  const day = kstDate();
  const salt = await saltOf(env, day);
  if (!salt) return none();
  const vid = (await sha256Hex(salt + "|" + ip + "|" + ua)).slice(0, 24);
  const bump = (kind, key) => env.DB.prepare(BUMP).bind(day, kind, String(key));
  const seen = async (mark) => {
    const r = await env.DB.prepare(`INSERT OR IGNORE INTO stats_visitors (day, vid, mark) VALUES (?, ?, ?)`).bind(day, vid, mark).run();
    return !(r.meta && r.meta.changes);
  };
  const lang = ["en", "ja"].includes(b.l) ? b.l : "ko";
  const ops = [];

  if (b.e === "pv") {
    let path = typeof b.p === "string" ? b.p : "";
    if (!PATH.test(path)) path = "(기타)";
    ops.push(bump("pv", path));
    if (!(await seen(""))) {
      const ref = typeof b.r === "string" && HOST.test(b.r) ? b.r : "(직접 방문)";
      const country = /^[A-Z]{2}$/.test((request.cf && request.cf.country) || "") ? request.cf.country : "??";
      ops.push(bump("visitors", ""), bump("ref", ref), bump("country", country), bump("lang", lang), bump("device", b.d === "m" ? "m" : "d"));
    }
  } else {
    ops.push(bump("ev", b.e));
    if (!(await seen(b.e))) ops.push(bump("evu", b.e));
    if (b.e === "global_click") ops.push(bump("global_click", lang));
    else if (typeof b.id === "string" && ID.test(b.id) && (b.e === "view_item" || b.e === "add_to_cart")) ops.push(bump(b.e, b.id));
  }
  await env.DB.batch(ops);
  return none();
}

// GET /admin/api/stats?days=30 — 날짜별 방문 · 주문, 기간 합계, 항목별 순위
export async function adminStats(env, url) {
  const days = [7, 30, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 30;
  const list = [];
  for (let i = days - 1; i >= 0; i--) list.push(kstDate(Date.now() - i * 86400000));
  const from = list[0], to = list[list.length - 1];

  const [daily, sums, orders, products] = await Promise.all([
    env.DB.prepare(`SELECT day, kind, SUM(n) AS n FROM stats_daily WHERE day BETWEEN ? AND ? AND kind IN ('visitors','pv') GROUP BY day, kind`).bind(from, to).all(),
    env.DB.prepare(`SELECT kind, key, SUM(n) AS n FROM stats_daily WHERE day BETWEEN ? AND ? AND kind NOT IN ('_salt','visitors') GROUP BY kind, key ORDER BY n DESC`).bind(from, to).all(),
    env.DB.prepare(`SELECT approved_at, amount, payment_json FROM orders WHERE status IN ('PAID','SHIPPED') AND approved_at >= ?`).bind(from).all(),
    loadProducts(env, { includeHidden: true }),
  ]);

  const byDay = Object.fromEntries(list.map((d) => [d, { day: d, visitors: 0, pv: 0, orders: 0, sales: 0 }]));
  for (const r of daily.results || []) if (byDay[r.day]) byDay[r.day][r.kind] = r.n;
  for (const o of orders.results || []) {
    const d = byDay[String(o.approved_at || "").slice(0, 10)];
    if (d) { d.orders += 1; d.sales += o.amount - canceledAmount(o.payment_json); }
  }

  const groups = {};
  for (const r of sums.results || []) (groups[r.kind] = groups[r.kind] || []).push({ key: r.key, n: r.n });
  const top = (kind, max = 12) => (groups[kind] || []).slice(0, max);
  const count = (kind, key) => ((groups[kind] || []).find((r) => r.key === key) || { n: 0 }).n;
  const names = Object.fromEntries(products.map((p) => [p.id, p.name]));
  const items = {};
  for (const r of groups.view_item || []) (items[r.key] = items[r.key] || { id: r.key, name: names[r.key] || r.key, views: 0, carts: 0 }).views = r.n;
  for (const r of groups.add_to_cart || []) (items[r.key] = items[r.key] || { id: r.key, name: names[r.key] || r.key, views: 0, carts: 0 }).carts = r.n;

  const rows = list.map((d) => byDay[d]);
  const total = (k) => rows.reduce((s, r) => s + r[k], 0);
  return json({
    days, from, to, daily: rows,
    totals: { visitors: total("visitors"), pv: total("pv"), orders: total("orders"), sales: total("sales") },
    funnel: { visitors: total("visitors"), viewItem: count("evu", "view_item"), addToCart: count("evu", "add_to_cart"), beginCheckout: count("evu", "begin_checkout"), orders: total("orders") },
    pages: top("pv", 15), refs: top("ref"), countries: top("country"), langs: top("lang"), devices: top("device"),
    items: Object.values(items).sort((a, b) => b.views - a.views).slice(0, 15),
    globalClicks: top("global_click"),
  }, 200, { "Cache-Control": "no-store" });
}
