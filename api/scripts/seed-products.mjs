// api/scripts/seed-products.mjs — 옛 Shop/products.js(코드 카탈로그)를 읽어 products 테이블용 INSERT 문을 만든다.
// 사용: git show <옛 커밋>:Shop/products.js > old.js && node scripts/seed-products.mjs old.js > seed-products.sql
// INSERT OR IGNORE 라 이미 있는 상품은 건드리지 않는다.
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(process.argv[2], "utf8");
const ctx = { window: {} };
ctx.window.window = ctx.window;
vm.createContext(ctx);
vm.runInContext(src.replace(/\bGOF\./g, "window.GOF.").replace(/\bGOF_PRODUCTS\b/g, "window.GOF_PRODUCTS").replace(/window\.window\./g, "window."), ctx);
const products = ctx.window.GOF_PRODUCTS;

const sitePath = (p) => p.replace(/^\.\//, "Shop/");
// 옛 설명 HTML에서 제품별 줄(Design Identity의 셋째 줄부터)만 뽑아 한 줄에 한 항목인 글로 바꾼다
function identityLines(html) {
  const part = html.split("Unisex 디자인으로 누구나 편하게 착용<br>")[1].split("- DESC.")[0];
  const text = part.replace(/<span[^>]*>.*$/s, "").replace(/<br>\s*(&nbsp;){4}/g, " ").replace(/&nbsp;/g, "").replace(/<br>/g, "\n");
  return text.split("\n").map((l) => l.replace(/^\s*•\s*/, "").trim()).filter(Boolean).join("\n");
}
const chartOf = (html) => (html.includes("size-youth") ? "youth" : html.includes("size-sp") ? "sp" : "");
const q = (v) => "'" + String(v).replace(/'/g, "''") + "'";

const rows = products.map((p, i) => {
  const colors = Object.fromEntries(Object.entries(p.colors).map(([c, imgs]) => [c, imgs.map(sitePath)]));
  const first = typeof p.description === "string" ? p.description : Object.values(p.description)[0];
  const desc = typeof p.description === "string" ? { "*": identityLines(p.description) }
    : Object.fromEntries(Object.entries(p.description).map(([c, h]) => [c, identityLines(h)]));
  const detail = Object.fromEntries(Object.entries(p.detail || {}).map(([l, v]) => [l, sitePath(v)]));
  const until = p.limitedUntil ? p.limitedUntil.replace(/\.\s*/g, "-") : "";
  const cols = {
    id: p.id, name: p.name, subtitle: p.subtitle || "", price: p.price, category: p.category, badge: p.badge || "",
    material: p.material || "", sizes_json: JSON.stringify(p.sizes), colors_json: JSON.stringify(colors),
    card_front: sitePath(p.front), card_back: sitePath(p.back), sold_out_json: JSON.stringify(p.soldOut || {}),
    desc_json: JSON.stringify(desc), size_chart: chartOf(first), detail_json: JSON.stringify(detail),
    musinsa_no: p.musinsaNo ? String(p.musinsaNo) : "", limited_until: until, status: "ACTIVE", sort: (i + 1) * 10,
  };
  return `INSERT OR IGNORE INTO products (${Object.keys(cols).join(", ")}) VALUES (${Object.values(cols).map((v) => (typeof v === "number" ? v : q(v))).join(", ")});`;
});

const notice = '현재 브랜드 스토어는 준비 중입니다. 지금은 무신사 스토어에서 만나보세요.';
const featured = ["essential-logo-tee", "golden-youth-art-tee", "pure-youth-art-tee", "spirit-art-tee"];
console.log("-- api/seed-products.sql — 옛 코드 카탈로그(Shop/products.js)를 products 테이블로 옮긴 초기 데이터. scripts/seed-products.mjs 로 생성.");
console.log(rows.join("\n"));
console.log(`INSERT OR IGNORE INTO settings (key, value) VALUES ('notice', ${q(notice)});`);
console.log(`INSERT OR IGNORE INTO settings (key, value) VALUES ('featured', ${q(JSON.stringify(featured))});`);
