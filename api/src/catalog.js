// api/src/catalog.js — 상품 카탈로그. 원본은 D1 products 테이블(관리자 페이지에서 편집)이고,
// 스토어 화면(GET /products)과 주문 금액 계산이 같은 테이블을 읽는다.

import { kstDate } from "./util.js";

export const RETURN_SHIPPING_FEE = 6000;
export const MAX_QTY = 10;

function parse(s, fallback) {
  try { const v = JSON.parse(s); return v == null ? fallback : v; } catch (e) { return fallback; }
}

export function rowToProduct(r) {
  return {
    id: r.id, name: r.name, subtitle: r.subtitle, price: r.price, category: r.category, badge: r.badge, material: r.material,
    sizes: parse(r.sizes_json, []), colors: parse(r.colors_json, {}), cardFront: r.card_front, cardBack: r.card_back,
    soldOut: parse(r.sold_out_json, {}), desc: parse(r.desc_json, {}), sizeChart: r.size_chart, detail: parse(r.detail_json, {}),
    i18n: parse(r.i18n_json, {}),
    musinsaNo: r.musinsa_no, limitedUntil: r.limited_until, status: r.status, sort: r.sort, updatedAt: r.updated_at,
  };
}

// 한정 판매 종료일(그날 포함)이 지났는가 — 한국 시간 기준
export function saleEnded(p, today = kstDate()) {
  return !!p.limitedUntil && today > p.limitedUntil;
}

export async function loadProducts(env, { includeHidden = false } = {}) {
  const sql = `SELECT * FROM products ${includeHidden ? "" : "WHERE status = 'ACTIVE'"} ORDER BY sort, created_at`;
  const { results } = await env.DB.prepare(sql).all();
  return (results || []).map(rowToProduct);
}

export async function loadProduct(env, id) {
  const r = await env.DB.prepare(`SELECT * FROM products WHERE id = ?`).bind(String(id)).first();
  return r ? rowToProduct(r) : null;
}

export async function loadSettings(env) {
  const { results } = await env.DB.prepare(`SELECT key, value FROM settings`).all();
  const m = Object.fromEntries((results || []).map((r) => [r.key, r.value]));
  return { notice: m.notice || "", featured: parse(m.featured, []) };
}

/**
 * 장바구니 항목을 검증하고 서버 가격으로 합계를 계산한다. 클라이언트가 보낸 금액·이름은 쓰지 않는다.
 * @returns {Promise<{ok:true, items:[], amount:number, orderName:string} | {ok:false, error:string}>}
 */
export async function priceItems(env, rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return { ok: false, error: "EMPTY_CART" };
  if (rawItems.length > 20) return { ok: false, error: "TOO_MANY_LINES" };

  const catalog = Object.fromEntries((await loadProducts(env)).map((p) => [p.id, p]));
  const today = kstDate();
  const items = [];
  let amount = 0;
  for (const it of rawItems) {
    const p = catalog[it && it.id];
    if (!p) return { ok: false, error: "UNKNOWN_PRODUCT" };
    if (saleEnded(p, today)) return { ok: false, error: "SALE_ENDED" };
    if (!Object.prototype.hasOwnProperty.call(p.colors, it.color)) return { ok: false, error: "UNKNOWN_COLOR" };
    if (!p.sizes.includes(it.size)) return { ok: false, error: "UNKNOWN_SIZE" };
    const qty = Number(it.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) return { ok: false, error: "BAD_QTY" };
    if ((p.soldOut[it.color] || []).includes(it.size)) return { ok: false, error: "SOLD_OUT" };
    items.push({ id: p.id, name: p.name, color: it.color, size: it.size, qty, unitPrice: p.price });
    amount += p.price * qty;
  }
  const first = items[0];
  const others = items.length - 1;
  const orderName = others > 0 ? `${shortName(first.name)} 외 ${others}건` : shortName(first.name);
  return { ok: true, items, amount, orderName };
}

function shortName(name) {
  return name.replace(/^\[[^\]]+\]\s*/, "").slice(0, 60);
}

// ---------- 관리자 저장용 검증 ----------

const PATH_RE = /^(?:(?:Shop|NewTrending)\/image\/[A-Za-z0-9._\-/]+|\/img\/[A-Za-z0-9]+)$/;
const okPath = (s) => typeof s === "string" && s.length <= 200 && PATH_RE.test(s) && !s.includes("..");
const NAME_RE = /^[^<>"'`|\\\n\r]+$/;   // 색상·사이즈 이름에 못 쓰는 글자

/**
 * 관리자 화면이 보낸 상품을 검증해 DB 열 값으로 바꾼다.
 * @returns {{ok:true, row:object} | {ok:false, error:string, field?:string}}
 */
export function validateProduct(b) {
  const bad = (field) => ({ ok: false, error: "BAD_PRODUCT", field });
  if (!b || typeof b !== "object") return bad("body");
  const str = (v, max) => (typeof v === "string" && v.length <= max ? v.trim() : null);

  const id = str(b.id, 60);
  if (!id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return bad("id");
  const name = str(b.name, 80);
  if (!name) return bad("name");
  const subtitle = str(b.subtitle ?? "", 120);
  if (subtitle == null) return bad("subtitle");
  const price = Number(b.price);
  if (!Number.isInteger(price) || price < 100 || price > 10000000) return bad("price");
  if (!["basic", "artwork"].includes(b.category)) return bad("category");
  if (!["", "NEW", "LIMITED"].includes(b.badge ?? "")) return bad("badge");
  const material = str(b.material ?? "", 120);
  if (material == null) return bad("material");

  if (!Array.isArray(b.sizes) || b.sizes.length < 1 || b.sizes.length > 8) return bad("sizes");
  const sizes = b.sizes.map((s) => String(s).trim());
  if (sizes.some((s) => !/^[A-Za-z0-9]{1,6}$/.test(s)) || new Set(sizes).size !== sizes.length) return bad("sizes");

  if (!b.colors || typeof b.colors !== "object" || Array.isArray(b.colors)) return bad("colors");
  const colorNames = Object.keys(b.colors);
  if (colorNames.length < 1 || colorNames.length > 6) return bad("colors");
  const colors = {};
  for (const c of colorNames) {
    if (!c.trim() || c.length > 12 || c !== c.trim() || !NAME_RE.test(c) || c === "*") return bad("colors");
    const imgs = b.colors[c];
    if (!Array.isArray(imgs) || imgs.length < 1 || imgs.length > 12 || !imgs.every(okPath)) return bad("images");
    colors[c] = imgs;
  }
  const all = Object.values(colors).flat();
  const cardFront = b.cardFront || all[0];
  const cardBack = b.cardBack || all[1] || all[0];
  if (!okPath(cardFront) || !okPath(cardBack)) return bad("card");

  const soldOut = {};
  for (const c of colorNames) {
    const list = (b.soldOut && b.soldOut[c]) || [];
    if (!Array.isArray(list) || list.some((s) => !sizes.includes(s))) return bad("soldOut");
    soldOut[c] = sizes.filter((s) => list.includes(s));
  }

  const desc = {};
  for (const [k, v] of Object.entries(b.desc || {})) {
    if (k !== "*" && !colorNames.includes(k)) continue;
    const t = str(v, 1000);
    if (t == null) return bad("desc");
    if (t) desc[k] = t.replace(/\r/g, "");
  }
  if (!["", "sp", "youth"].includes(b.sizeChart ?? "")) return bad("sizeChart");

  const detail = {};
  for (const [lang, v] of Object.entries(b.detail || {})) {
    if (!["ko", "en", "ja", "zh"].includes(lang)) return bad("detail");
    if (v) { if (!okPath(v)) return bad("detail"); detail[lang] = v; }
  }
  // 영문 · 일본어 페이지용 번역 (한 줄 설명 · 소재 · 상세 설명). 빈 값은 저장하지 않는다
  const i18n = {};
  for (const lang of ["en", "ja"]) {
    const src = (b.i18n && b.i18n[lang]) || {};
    const t = {};
    for (const [k, max] of [["subtitle", 160], ["material", 160], ["desc", 1500]]) {
      const v = str(src[k] ?? "", max);
      if (v == null) return bad("i18n");
      if (v) t[k] = v.replace(/\r/g, "");
    }
    if (Object.keys(t).length) i18n[lang] = t;
  }
  const musinsaNo = String(b.musinsaNo ?? "").trim();
  if (!/^\d{0,12}$/.test(musinsaNo)) return bad("musinsaNo");
  const limitedUntil = String(b.limitedUntil ?? "").trim();
  if (limitedUntil && !/^\d{4}-\d{2}-\d{2}$/.test(limitedUntil)) return bad("limitedUntil");
  if (!["ACTIVE", "HIDDEN"].includes(b.status)) return bad("status");
  const sort = Number.isInteger(Number(b.sort)) ? Number(b.sort) : 0;

  return {
    ok: true,
    row: {
      id, name, subtitle, price, category: b.category, badge: b.badge ?? "", material,
      sizes_json: JSON.stringify(sizes), colors_json: JSON.stringify(colors), card_front: cardFront, card_back: cardBack,
      sold_out_json: JSON.stringify(soldOut), desc_json: JSON.stringify(desc), size_chart: b.sizeChart ?? "",
      detail_json: JSON.stringify(detail), i18n_json: JSON.stringify(i18n), musinsa_no: musinsaNo, limited_until: limitedUntil, status: b.status, sort,
    },
  };
}
