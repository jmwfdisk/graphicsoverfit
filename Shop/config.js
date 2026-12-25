// Shop/config.js — 프론트 설정 (공개 가능한 값만)
// - API_BASE: 로컬(python http.server 8080 + wrangler dev 8787)이면 자동으로 localhost API 사용
// - TOSS_CLIENT_KEY: 결제위젯 클라이언트 키 (test_gck_ → 실서비스 live_gck_). 시크릿 키는 절대 여기 두지 말 것.
(function () {
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  window.GOF_CONFIG = {
    API_BASE: isLocal ? "http://localhost:8787" : "https://gof-shop-api.k-market-pages.workers.dev",
    TOSS_CLIENT_KEY: "test_gck_docs_Ovk5rk1EwkEbP0W43n07xlzm",
    SUPPORT_EMAIL: "gomgomgirlmarket@gmail.com",
    INSTAGRAM: "https://www.instagram.com/graphicsoverfit/",
    RETURN_ADDRESS: "대전광역시 대덕구 오정로41번길 12, 2층 (그래픽스오버핏)",
  };

  // 화면 언어 : 영문 · 일본어 페이지(/en/ , /ja/)는 <html lang> 이 다르다. 그 밖에는 한국어.
  const LANG = { en: "en", ja: "ja" }[document.documentElement.lang] || "ko";
  window.GOF_LANG = LANG;
  // 영문 · 일본어 페이지 전용 문구와 구매처. 해외 손님은 자체 결제 대신 MUSINSA Global 로 보낸다.
  const GLOBAL_JP = "https://global.musinsa.com/jp/brands/graphicsoverfit";
  const GLOBAL_US = "https://global.musinsa.com/us/brands/graphicsoverfit";
  window.GOF_INTL = {
    en: {
      storeUrl: GLOBAL_US, altUrl: GLOBAL_JP,
      buy: "Buy on MUSINSA Global", alt: "Shop from Japan",
      notice: "Prices are shown in Korean won. International orders are placed through",
      shipTitle: "Shipping & returns",
      shipBody: "International orders, payment, shipping and returns are handled by MUSINSA Global under its own policies. Prices shown here are the Korean store prices and may differ at checkout.",
      infoTitle: "Product information",
      legal: { terms: "Terms (Korean)", privacy: "Privacy Policy (Korean)", ceo: "CEO", tel: "Tel", email: "Email", bizNo: "Business registration no.", mailOrder: "Mail-order business no.", privacyOfficer: "Privacy officer" },
    },
    ja: {
      storeUrl: GLOBAL_JP, altUrl: GLOBAL_US,
      buy: "MUSINSA Globalで購入", alt: "アメリカから購入",
      notice: "価格は韓国ウォンで表示しています。海外からのご注文は",
      noticeTail: "をご利用ください。",
      shipTitle: "配送・返品について",
      shipBody: "海外からのご注文・お支払い・配送・返品は、MUSINSA Globalの規定に基づき同ストアで承ります。こちらに表示している価格は韓国ストアの価格で、ご購入時の価格と異なる場合があります。",
      infoTitle: "商品情報",
      legal: { terms: "利用規約（韓国語）", privacy: "プライバシーポリシー（韓国語）", ceo: "代表", tel: "電話", email: "メール", bizNo: "事業者登録番号", mailOrder: "通信販売業届出番号", privacyOfficer: "個人情報保護責任者" },
    },
  }[LANG] || null;

  // 방문 분석. 측정 ID 를 넣으면 그 서비스가 켜진다(빈 값이면 불러오지 않는다). 관리자 화면의 "방문 분석"은 ID 와 무관하게 자체 집계로 채워진다.
  //   GA4   : Google Analytics 속성의 측정 ID ("G-XXXXXXXXXX")
  //   NAVER : 네이버 애널리틱스 사이트 정보의 발급 ID
  window.GOF_ANALYTICS = { GA4: "G-870HJE2L37", NAVER: "906486569a11a0" };

  // GOF_track(이름, 값) — 자체 집계(Worker /t , 쿠키 없음)와 GA4 로 같은 이벤트를 보낸다.
  //   이름 : view_item · add_to_cart · begin_checkout · purchase · global_click
  //   값   : { id, name, price, qty, value, orderId } 중 필요한 것
  // 운영자 본인의 방문을 빼려면 사이트 주소 뒤에 ?notrack=1 을 붙여 한 번 연다(그 브라우저에서 계속 제외. 되돌리기는 ?notrack=0).
  (function () {
    const A = window.GOF_ANALYTICS;
    let off = false;
    try {
      const q = new URLSearchParams(location.search).get("notrack");
      if (q === "1") localStorage.setItem("gof_notrack", "1");
      if (q === "0") localStorage.removeItem("gof_notrack");
      off = localStorage.getItem("gof_notrack") === "1";
    } catch (e) { /* 저장소를 못 쓰는 브라우저 */ }
    if (navigator.webdriver) off = true;

    function send(body) {
      const url = GOF_CONFIG.API_BASE + "/t", text = JSON.stringify(body);
      try {
        if (navigator.sendBeacon && navigator.sendBeacon(url, text)) return;
        fetch(url, { method: "POST", body: text, mode: "no-cors", keepalive: true }).catch(() => {});
      } catch (e) { /* 집계 실패는 화면에 영향을 주지 않는다 */ }
    }

    const third = !off && !isLocal;
    if (third && A.GA4) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { dataLayer.push(arguments); };
      gtag("js", new Date());
      gtag("config", A.GA4);
      const s = document.createElement("script");
      s.async = true; s.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(A.GA4);
      document.head.appendChild(s);
    }
    if (third && A.NAVER) {
      const s = document.createElement("script");
      s.async = true; s.src = "https://wcs.pstatic.net/wcslog.js";
      s.onload = function () {
        window.wcs_add = window.wcs_add || {};
        wcs_add.wa = A.NAVER;
        if (window.wcs && window.wcs_do) wcs_do();
      };
      document.head.appendChild(s);
    }

    window.GOF_track = function (name, v) {
      if (off) return;
      v = v || {};
      send({ e: name, l: LANG, id: v.id || "" });
      if (!window.gtag || !third) return;
      const item = v.id ? [{ item_id: v.id, item_name: v.name || v.id, price: v.price || 0, quantity: v.qty || 1 }] : undefined;
      if (name === "global_click") gtag("event", "global_click", { language: LANG });
      else if (name === "purchase") gtag("event", "purchase", { transaction_id: v.orderId || "", value: v.value || 0, currency: "KRW" });
      else gtag("event", name, { currency: "KRW", value: v.value || (v.price || 0) * (v.qty || 1), items: item });
    };

    if (off) return;
    // 페이지 열람 : 주소(쿼리 제외), 처음 들어온 곳(다른 사이트이거나 utm_source), 화면 폭
    let path = location.pathname;
    try { path = decodeURI(path); } catch (e) { /* 그대로 */ }
    path = path.replace(/\/index\.html$/, "/");
    let ref = "";
    try {
      const utm = new URLSearchParams(location.search).get("utm_source");
      const host = document.referrer ? new URL(document.referrer).hostname : "";
      ref = (utm || (host && host !== location.hostname ? host : "")).toLowerCase().replace(/^(www|m)\./, "");
    } catch (e) { /* 알 수 없는 유입 */ }
    send({ e: "pv", p: path, l: LANG, r: ref, d: window.innerWidth < 768 ? "m" : "d" });
  })();

  // 사업자 정보 — 법정 표시 항목. 빈 문자열이면 페이지에 "[항목 입력]" 자리표시자가 분홍색으로 표시됨.
  // 채우면 이용약관·개인정보처리방침·푸터에 자동 반영.
  window.GOF_BUSINESS = {
    brand: "그래픽스오버핏 (GRAPHICS OVERFIT)",
    company: "곰곰소녀마켓",     // 상호 (사업자등록증 기준) — index.html 푸터 값
    ceo: "정민우",              // 대표자 성명 (통신판매업신고증 기준)
    address: "대전광역시 대덕구 오정로41번길 12, 2층 (오정동)",  // 통신판매업신고증(2024-12-30, 대전 대덕구) 소재지
    phone: "070-4759-5483",   // 대표 전화
    email: "gomgomgirlmarket@gmail.com",
    bizNo: "562-04-02746",    // 사업자등록번호
    mailOrderNo: "제2024-대전대덕-0620호", // 통신판매업 신고번호 (2024-12-30 대전광역시 대덕구청)
    privacyOfficer: "정민우",   // 개인정보보호책임자 성명
    privacyOfficerContact: "gomgomgirlmarket@gmail.com",
    hosting: "GitHub, Inc. (GitHub Pages)",
    effectiveDate: "2026-10-01", // 이용약관 시행일
    privacyEffectiveDate: "2027-01-02", // 개인정보처리방침 시행일
  };

  // 방침 변경 공지 — 이 날까지 방침 페이지 위와 푸터에 보인다. 지나면 저절로 내려간다.
  window.GOF_NOTICE_ON = Date.now() < Date.parse("2027-02-01T00:00:00+09:00");

  // 페이지 안의 <span data-biz="키"> 를 채운다. 값이 없으면 자리표시자.
  const LABELS = { company: "상호", ceo: "대표자", address: "사업장 주소", phone: "전화번호", email: "이메일", bizNo: "사업자등록번호",
    mailOrderNo: "통신판매업 신고번호", privacyOfficer: "개인정보보호책임자", privacyOfficerContact: "책임자 연락처", hosting: "호스팅 제공자", effectiveDate: "시행일", privacyEffectiveDate: "시행일", brand: "브랜드" };
  window.GOF_fillBusiness = function () {
    document.querySelectorAll("[data-biz]").forEach((el) => {
      const k = el.getAttribute("data-biz"); const v = (GOF_BUSINESS[k] || "").trim();
      if (v) { el.textContent = v; el.classList.remove("ph"); }
      else { el.textContent = "[" + (LABELS[k] || k) + " 입력]"; el.classList.add("ph"); }
    });
  };
  // 공통 법정 푸터 HTML
  window.GOF_legalFooterHTML = function (prefix) {
    prefix = prefix || "./";
    const t = window.GOF_INTL && GOF_INTL.legal;
    if (t) return `<div class="legal-links"><a href="${prefix}terms.html">${t.terms}</a> · <a href="${prefix}privacy.html"><b>${t.privacy}</b></a></div>
      <div class="legal-biz">
        <span data-biz="company"></span> · ${t.ceo} <span data-biz="ceo"></span> · <span data-biz="address"></span> · ${t.tel} <span data-biz="phone"></span> · ${t.email} <span data-biz="email"></span><br>
        ${t.bizNo} <span data-biz="bizNo"></span> · ${t.mailOrder} <span data-biz="mailOrderNo"></span> · ${t.privacyOfficer} <span data-biz="privacyOfficer"></span> (<span data-biz="privacyOfficerContact"></span>)
      </div>`;
    const notice = window.GOF_NOTICE_ON ? `<div class="legal-links"><a href="${prefix}privacy.html#notice"><b>[공지] 개인정보처리방침 변경 안내 (2027-01-02 시행)</b></a></div>` : "";
    return `${notice}<div class="legal-links"><a href="${prefix}terms.html">이용약관</a> · <a href="${prefix}privacy.html"><b>개인정보처리방침</b></a> · <a href="${prefix}return.html">교환·반품 접수</a></div>
      <div class="legal-biz">
        <span data-biz="company"></span> · 대표 <span data-biz="ceo"></span> · <span data-biz="address"></span> · 전화 <span data-biz="phone"></span> · 이메일 <span data-biz="email"></span><br>
        사업자등록번호 <span data-biz="bizNo"></span> · 통신판매업신고 <span data-biz="mailOrderNo"></span> · 개인정보보호책임자 <span data-biz="privacyOfficer"></span> (<span data-biz="privacyOfficerContact"></span>)
      </div>`;
  };
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("[data-legal-footer]").forEach((el) => { el.innerHTML = GOF_legalFooterHTML(el.getAttribute("data-legal-footer") || "./"); });
    GOF_fillBusiness();
  });
})();
