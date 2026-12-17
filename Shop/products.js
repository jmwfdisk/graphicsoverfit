// Shop/products.js — 상품 카탈로그 로더.
// 상품의 원본은 서버 DB(관리자 페이지에서 편집)이고, 여기서는 GET /products 로 받아 화면용 모양으로 바꾼다.
// 마지막으로 받은 목록을 브라우저에 보관해 다음 방문 때 먼저 그리고, 새 목록이 오면 "gof:products" 이벤트로 알린다.
// 쓰는 쪽 : GOF.ready.then(() => { … GOF_PRODUCTS 사용 … }). config.js 가 먼저 로드되어야 한다.

window.GOF_RETURN_SHIPPING_FEE = 6000; // 단순 변심 교환·반품 왕복 배송비 (고객 부담)

// 상품정보제공고시(의류) 공통 항목 — 빈 문자열이면 모달에 "[항목 입력]" 자리표시자로 표시됨
window.GOF_NOTICE = {
  material: "면(코튼) 100% · 20수 싱글 원단",   // 기본값. 제품별 소재가 있으면 그 값을 우선
  maker: "그래픽스 오버핏",   // 제조자 / 수입자
  origin: "대한민국",        // 제조국
  washing: "단독 세탁 · 찬물 손세탁 또는 세탁망 사용 · 뒤집어서 세탁 · 표백제 사용 금지 · 건조기 사용 금지 · 그래픽 부위 직접 다림질 금지",
  warranty: "관계 법령 및 소비자분쟁해결기준에 따름 (수령 후 7일 이내 교환·반품, 불량 시 판매자 부담)",
};

// 영문 · 일본어 페이지에서 쓰는 공통 문구 (상품별 번역은 관리자 페이지의 English · 日本語 칸)
const GOF_PRODUCT_TEXT = {
  en: {
    notice: {
      material: "100% cotton · 20s single jersey", maker: "Graphics Overfit", origin: "Republic of Korea",
      washing: "Wash separately · Cold hand wash or use a laundry net · Wash inside out · Do not bleach · Do not tumble dry · Do not iron directly on the graphic",
    },
    identity: ["Oversized silhouette with bold graphic design", "Unisex design, easy for anyone to wear"],
    common: ["Heavyweight 20s single jersey, 200 g or more", "Tenter and tumble finishing to minimize shrinkage", "Taped neckline to keep its shape", "High-quality transfer / screen printing by Graphics Overfit"],
    sizeChart: "Size chart",
    colors: { "블랙": "Black", "화이트": "White", "베이지": "Beige", "그레이": "Gray", "차콜": "Charcoal", "네이비": "Navy", "아이보리": "Ivory", "레드": "Red", "블루": "Blue", "그린": "Green", "브라운": "Brown", "핑크": "Pink", "옐로우": "Yellow", "카키": "Khaki" },
  },
  ja: {
    notice: {
      material: "綿（コットン）100% · 20番手シングル天竺", maker: "Graphics Overfit", origin: "大韓民国",
      washing: "単独洗い · 冷水で手洗い、または洗濯ネット使用 · 裏返して洗濯 · 漂白剤使用不可 · 乾燥機使用不可 · グラフィック部分への直接アイロン不可",
    },
    identity: ["オーバーフィットシルエットと感覚的なグラフィックデザイン", "ユニセックスデザインで誰でも気軽に着用可能"],
    common: ["200g以上の20番手シングル天竺を使用", "テンター・タンブラー加工で生地の縮みを最小限に", "首元の伸びを防ぐテーピング仕様", "Graphics Overfitの高品質な転写 / シルクスクリーンプリント"],
    sizeChart: "サイズ表",
    colors: { "블랙": "ブラック", "화이트": "ホワイト", "베이지": "ベージュ", "그레이": "グレー", "차콜": "チャコール", "네이비": "ネイビー", "아이보리": "アイボリー", "레드": "レッド", "블루": "ブルー", "그린": "グリーン", "브라운": "ブラウン", "핑크": "ピンク", "옐로우": "イエロー", "카키": "カーキ" },
  },
}[window.GOF_LANG] || null;
if (GOF_PRODUCT_TEXT) Object.assign(window.GOF_NOTICE, GOF_PRODUCT_TEXT.notice, { warranty: "" });

window.GOF_PRODUCTS = [];
window.GOF_STORE = { notice: "", featured: [] };   // 스토어 설정 (안내 문구, 메인 화면 제품 칸)
window.GOF = window.GOF || {};

(function () {
  const CACHE_KEY = "gof_products_v1";
  const ROOT = new URL("../", document.currentScript.src).href;   // 사이트 루트 (이 파일은 Shop/ 안에 있다)
  const API = (window.GOF_CONFIG && GOF_CONFIG.API_BASE) || "";

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // DB의 사진 경로 → 주소. 'Shop/image/a.png' 는 사이트 기준, '/img/ID' 는 관리자가 올린 사진(API 서버)
  const asset = (p) => (!p ? "" : /^https?:\/\//.test(p) ? p : p.startsWith("/img/") ? API + p : ROOT + p);

  const LANG = window.GOF_LANG || "ko";
  const TEXT = GOF_PRODUCT_TEXT;
  const IDENTITY = TEXT ? TEXT.identity : ["오버핏 실루엣과 감각적인 그래픽 디자인", "Unisex 디자인으로 누구나 편하게 착용"];
  const COMMON = TEXT ? TEXT.common : ["200G 이상 중량의 20수 싱글원단 사용", "덴타, 덤블 가공으로 원단 수축 최소화", "넥 라인 늘어남 방지를 위한 테이핑 처리", "그래픽스 오버핏의 고품질 전사 / 나염 프린팅"];
  const bullets = (lines) => `<ul class="desc-list">${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;

  // 상세 설명 HTML : 공통 두 줄 + 제품별 줄(관리자가 한 줄에 한 항목으로 입력) + 공통 원단 안내 + 사이즈표
  function descHTML(text, sizeChart) {
    const own = String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
    return `<b class="desc-head">- Design Identity</b>${bullets([...IDENTITY, ...own])}`
      + `<b class="desc-head">- DESC.</b>${bullets(COMMON)}`
      + (sizeChart ? `<img class="desc-chart" src="${ROOT}Shop/image/size-${sizeChart === "youth" ? "youth" : "sp"}.png" alt="${TEXT ? TEXT.sizeChart : "사이즈표"}">` : "");
  }

  function normalize(p) {
    const colors = {};
    Object.keys(p.colors || {}).forEach((c) => { colors[c] = p.colors[c].map(asset); });
    const names = Object.keys(colors);
    // 영문 · 일본어 페이지 : 관리자가 넣은 번역(한 줄 설명 · 소재 · 상세 설명)이 있으면 그 값, 없으면 한국어 값
    const tr = (LANG !== "ko" && p.i18n && p.i18n[LANG]) || {};
    const d = (tr.desc ? { "*": tr.desc } : p.desc) || {};
    const perColor = names.some((c) => d[c]);
    const description = perColor
      ? Object.fromEntries(names.map((c) => [c, descHTML(d[c] || d["*"], p.sizeChart)]))
      : descHTML(d["*"], p.sizeChart);
    const detail = {};
    Object.keys(p.detail || {}).forEach((l) => { detail[l] = asset(p.detail[l]); });
    return {
      id: p.id, name: p.name, subtitle: tr.subtitle || p.subtitle, price: p.price, category: p.category, badge: p.badge || "", material: tr.material || (TEXT ? "" : p.material || ""),
      sizes: p.sizes || [], colors, front: asset(p.cardFront), back: asset(p.cardBack), soldOut: p.soldOut || {}, description,
      detail: Object.keys(detail).length ? detail : null, musinsaNo: p.musinsaNo || "",
      limitedUntil: p.limitedUntil ? p.limitedUntil.replace(/-/g, ". ") : "",   // 화면 표시용 '2026. 12. 25'
      ended: !!p.ended,   // 한정 판매 종료일이 지남
    };
  }

  function apply(data) {
    window.GOF_PRODUCTS = (data.products || []).map(normalize);
    window.GOF_STORE = { notice: (data.settings && data.settings.notice) || "", featured: (data.settings && data.settings.featured) || [] };
  }

  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch (e) { cached = null; }
  if (cached && Array.isArray(cached.products)) apply(cached);

  const fresh = fetch(API + "/products")
    .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then((data) => {
      if (!Array.isArray(data.products)) throw new Error("bad response");
      apply(data);
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch (e) { /* 사파리 프라이빗 모드 등 */ }
      document.dispatchEvent(new CustomEvent("gof:products"));
      return true;
    })
    .catch((e) => { console.warn("[products] 상품 목록을 받지 못했습니다:", e.message); return false; });

  // 보관해 둔 목록이 있으면 바로, 없으면 서버 응답을 기다린 뒤 풀린다 (실패해도 풀린다 — 그때는 목록이 비어 있음)
  GOF.ready = cached ? Promise.resolve(true) : fresh;
  GOF.fresh = fresh;
})();

// 편의 함수
GOF.findProduct = (id) => GOF_PRODUCTS.find((p) => p.id === id) || null;
GOF.colorsOf = (p) => Object.keys(p.colors);
GOF.imagesOf = (p, color) => p.colors[color] || p.colors[GOF.colorsOf(p)[0]];
GOF.descOf = (p, color) => (typeof p.description === "string" ? p.description : (p.description[color] || Object.values(p.description)[0]));
GOF.isSoldOut = (p, color, size) => {
  if (p.ended || !p.colors[color]) return true;
  const list = p.soldOut[color] || [];
  return size ? list.includes(size) : p.sizes.every((s) => list.includes(s));
};
GOF.isAllSoldOut = (p) => GOF.colorsOf(p).every((c) => GOF.isSoldOut(p, c));
GOF.shortName = (p) => p.name.replace(/^\[[^\]]+\]\s*/, "");   // '[BASIC] ESSENTIAL LOGO TEE' → 'ESSENTIAL LOGO TEE'
// 색상 이름은 한국어가 원본(장바구니 · 품절 정보의 키). 화면에 보일 때만 언어에 맞춘다
GOF.colorLabel = (c) => (GOF_PRODUCT_TEXT && GOF_PRODUCT_TEXT.colors[c]) || c;
GOF.swatch = (c) => ({ "블랙": "#111", "화이트": "#fff", "베이지": "#e8d9c0", "그레이": "#9a9a9a", "차콜": "#3a3a3a", "네이비": "#1f2a44", "아이보리": "#f4efe2" }[c] || "#888");
GOF.won = (n) => "₩" + new Intl.NumberFormat("ko-KR").format(n);
