// api/public/admin/admin.js — 관리자 화면. 주소의 # 로 화면을 바꾸고, 데이터는 같은 출처의 /admin/api/* 에서 읽는다.
// 화면에 넣는 모든 값은 esc() 를 거친다. 인라인 style 은 보안 헤더가 막으므로 쓰지 않는다.

(function () {
  "use strict";

  const API = "/admin/api";
  const view = document.getElementById("view");
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const won = (n) => "₩\u00a0" + new Intl.NumberFormat("ko-KR").format(n || 0);
  let me = null;        // { email, name, siteUrl, carriers, returnShippingFee }

  // ---------- 공통 ----------

  async function api(path, opts = {}) {
    const init = { method: opts.method || "GET", headers: {}, credentials: "same-origin" };
    if (init.method !== "GET") init.headers["X-GOF-Admin"] = "1";
    if (opts.body !== undefined) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(opts.body); }
    if (opts.raw) { init.body = opts.raw; }
    let res;
    try { res = await fetch(API + path, init); } catch (e) { throw new Error("서버와 통신하지 못했습니다."); }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== "/login") { showLogin(); throw new Error("로그인이 필요합니다."); }
    if (!res.ok) { const err = new Error(errorText(data)); err.data = data; throw err; }
    return data;
  }

  const ERRORS = {
    BAD_LOGIN: "이메일 또는 비밀번호가 맞지 않습니다.", TOO_MANY_ATTEMPTS: "시도가 너무 많습니다. 10분 뒤 다시 해 주세요.",
    BAD_CARRIER: "택배사를 골라 주세요.", BAD_TRACKING: "송장 번호는 숫자 8~20자리입니다.", NOT_SHIPPABLE: "결제 완료된 주문만 발송 처리할 수 있습니다.",
    NOT_CANCELABLE: "취소할 수 없는 상태의 주문입니다.", BAD_CANCEL_AMOUNT: "취소 금액을 확인해 주세요. 남은 결제 금액보다 클 수 없습니다.",
    NO_PAYMENT: "결제 정보가 없는 주문입니다.", ID_TAKEN: "이미 쓰고 있는 상품 주소(id)입니다.", TOO_LARGE: "사진이 너무 큽니다. (1.5MB 이하)",
    NOT_AN_IMAGE: "JPG · PNG · WebP 사진만 올릴 수 있습니다.", ALREADY_REFUNDED: "이미 환불된 접수입니다.", NOT_CHANGEABLE: "바꿀 수 없는 접수입니다.",
    FORBIDDEN: "허용되지 않은 요청입니다. 화면을 새로 고쳐 주세요.",
    BAD_COUPON: "쿠폰 입력값을 확인해 주세요. (금액 100원 이상, 비율 1~90%)", CODE_TAKEN: "이미 쓰고 있는 쿠폰 코드입니다.", COUPON_OFF: "발급을 중지한 쿠폰입니다.",
    COUPON_NOT_FOUND: "쿠폰을 찾을 수 없습니다.", BAD_BENEFITS: "혜택 값을 확인해 주세요. (적립률 0~20%)", BAD_POINTS: "적립금 금액을 확인해 주세요.",
    POINTS_SHORT: "회원의 적립금보다 많이 뺄 수 없습니다.", REASON_REQUIRED: "사유를 적어 주세요.",
  };
  const FIELDS = {
    id: "상품 주소(id)", name: "상품 이름", subtitle: "한 줄 설명", price: "가격", sizes: "사이즈", colors: "색상 이름", images: "사진",
    card: "카드 사진", soldOut: "품절 표시", desc: "설명", i18n: "영문 · 일본어 번역", detail: "상세 이미지", musinsaNo: "무신사 상품 번호", limitedUntil: "한정 판매 종료일", material: "소재",
  };
  function errorText(d) {
    if (d.error === "BAD_PRODUCT") return (FIELDS[d.field] || "입력값") + "을(를) 확인해 주세요.";
    return ERRORS[d.error] || (d.message ? d.message + " (" + d.error + ")" : "처리하지 못했습니다. (" + (d.error || "오류") + ")");
  }

  let toastTimer;
  function toast(text, isErr) {
    const t = $("toast");
    t.textContent = text;
    t.className = "toast" + (isErr ? " err" : "");
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, isErr ? 5000 : 2500);
  }

  // 되돌릴 수 없는 버튼 : 한 번 누르면 "한 번 더 누르면 실행"으로 바뀌고 4초 안에 다시 눌러야 실행된다
  function confirmTwice(btn) {
    if (btn.dataset.armed === "1") { btn.dataset.armed = ""; return true; }
    const original = btn.textContent;
    btn.dataset.armed = "1";
    btn.classList.add("armed");
    btn.textContent = "한 번 더 누르면 실행";
    setTimeout(() => { if (btn.isConnected && btn.dataset.armed === "1") { btn.dataset.armed = ""; btn.classList.remove("armed"); btn.textContent = original; } }, 4000);
    return false;
  }

  function imgUrl(path) {
    if (!path) return "";
    if (path.startsWith("/img/")) return path;
    return (me && me.siteUrl ? me.siteUrl : "") + "/" + path;
  }

  // '2026-12-16T14:02:00+09:00' 또는 UTC 'YYYY-MM-DD HH:MM:SS' → '12. 16 14:02' (한국 시간)
  function when(s) {
    if (!s) return "—";
    const d = new Date(/[zZ+]|T.*-\d\d:/.test(s) ? s : s.replace(" ", "T") + "Z");
    if (isNaN(d)) return esc(s);
    const k = new Date(d.getTime() + 9 * 3600000).toISOString();
    return k.slice(5, 7) + ". " + k.slice(8, 10) + " " + k.slice(11, 16);
  }
  const phone = (p) => String(p || "").replace(/^(\d{3})(\d{3,4})(\d{4})$/, "$1-$2-$3");
  const itemText = (it) => `${esc(it.color)} / ${esc(it.size)} × ${it.qty}`;

  const ORDER_ST = {
    PAID: ["new", "발송 대기"], WAITING_DEPOSIT: ["", "입금 대기"], SHIPPED: ["ok", "발송 완료"], CANCELED: ["off", "취소 · 환불"],
    READY: ["off", "결제 전"], FAILED: ["off", "결제 실패"],
  };
  const RETURN_ST = { RECEIVED: ["new", "접수"], APPROVED: ["", "승인"], REFUNDED: ["off", "환불 완료"], REJECTED: ["off", "거절"], EXCHANGED: ["ok", "교환 완료"] };
  const stTag = (map, s) => `<span class="st ${(map[s] || ["", s])[0]}">${esc((map[s] || ["", s])[1])}</span>`;
  const REASON = { CHANGE_OF_MIND: "단순 변심", DEFECT: "불량", WRONG_ITEM: "오배송" };

  // ---------- 로그인 ----------

  function showLogin() {
    me = null;
    $("app").hidden = true;
    $("login").hidden = false;
    $("loginPw").value = "";
  }

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("loginErr").textContent = "";
    try {
      await api("/login", { method: "POST", body: { email: $("loginEmail").value, password: $("loginPw").value } });
      await start();
    } catch (err) { $("loginErr").textContent = err.message; }
  });

  $("logoutBtn").addEventListener("click", async () => {
    try { await api("/logout", { method: "POST", body: {} }); } catch (e) { /* 이미 끊긴 세션 */ }
    showLogin();
  });

  async function start() {
    try { me = await api("/me"); } catch (e) { return; }
    $("login").hidden = true;
    $("app").hidden = false;
    $("who").textContent = me.name || me.email;
    $("storeLink").href = (me.siteUrl || "") + "/Shop/Shop.html";
    route();
    refreshBadges();
  }

  async function refreshBadges() {
    try {
      const s = await api("/summary");
      const set = (id, n) => { $(id).textContent = n; $(id).hidden = !n; };
      set("navToShip", s.toShip); set("navReturns", s.returns);
      return s;
    } catch (e) { return null; }
  }

  // ---------- 라우터 ----------

  const PARENT = { order: "orders", product: "products", member: "members" };
  function route() {
    if (!me) return;
    const [name, arg] = (location.hash || "#orders").slice(1).split("/");
    const key = { orders: 1, order: 1, products: 1, product: 1, returns: 1, settings: 1, members: 1, member: 1, benefits: 1, mail: 1, stats: 1 }[name] ? name : "orders";
    document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === (PARENT[key] || key)));
    view.innerHTML = `<p class="empty">불러오는 중…</p>`;
    window.scrollTo(0, 0);
    const run = { orders: viewOrders, order: viewOrder, products: viewProducts, product: viewProduct, returns: viewReturns, settings: viewSettings, members: viewMembers, member: viewMember, benefits: viewBenefits, mail: viewMail, stats: viewStats }[key];
    run(arg ? decodeURIComponent(arg) : "").catch((e) => { view.innerHTML = `<p class="empty">${esc(e.message)}</p>`; });
  }
  window.addEventListener("hashchange", route);

  // 표의 줄을 누르거나 Enter 로 이동
  view.addEventListener("click", (e) => {
    const tr = e.target.closest("tr.go");
    if (tr && !e.target.closest("button, a, input, select")) location.hash = tr.dataset.go;
  });
  view.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("tr.go")) location.hash = e.target.dataset.go;
  });

  // ---------- 방문 분석 ----------

  const statsState = { days: 30 };
  const num = (n) => new Intl.NumberFormat("ko-KR").format(n || 0);
  const pct = (a, b) => (b ? (Math.round((a / b) * 1000) / 10) + "%" : "—");
  const md = (d) => d.slice(5, 7) + ". " + d.slice(8, 10);
  let regionNames;
  function countryName(code) {
    if (code === "??") return "알 수 없음";
    try { regionNames = regionNames || new Intl.DisplayNames(["ko"], { type: "region" }); return regionNames.of(code) || code; } catch (e) { return code; }
  }
  const LANG_PAGE = { ko: "한국어 페이지", en: "영문 페이지", ja: "일본어 페이지" };
  const DEVICE = { m: "모바일 (폭 768px 미만)", d: "PC · 태블릿" };

  // 항목별 순위 : 이름 + 막대 + 수
  function rankList(rows, name) {
    if (!rows.length) return `<p class="hint">아직 기록이 없습니다.</p>`;
    const max = Math.max(...rows.map((r) => r.n), 1);
    return `<div class="rank">${rows.map((r) => `
      <span class="rk-name" title="${esc(name(r.key))}">${esc(name(r.key))}</span>
      <progress max="${max}" value="${r.n}"></progress>
      <b class="num">${num(r.n)}</b>`).join("")}</div>`;
  }

  // 날짜별 방문자 막대. 높이는 SVG 속성으로 준다. 왼쪽 눈금은 0부터 같은 간격으로 최대 5칸
  function dayChart(rows) {
    const max = Math.max(...rows.map((r) => r.visitors), 1);
    let step = 1;
    for (let k = 1; step * 5 < max; k *= 10) for (const m of [1, 2, 5]) { step = m * k; if (step * 5 >= max) break; }
    const n = Math.ceil(max / step), top = n * step, w = rows.length * 10;
    const ticks = Array.from({ length: n + 1 }, (_, i) => i * step);
    const lines = ticks.slice(1).map((t) => `<line x1="0" x2="${w}" y1="${100 - (t / top) * 100}" y2="${100 - (t / top) * 100}"/>`).join("");
    const bars = rows.map((r, i) => {
      const h = Math.round((r.visitors / top) * 100 * 10) / 10;
      return `<rect x="${i * 10 + 1.5}" y="${100 - h}" width="7" height="${h}"><title>${md(r.day)} · 방문자 ${num(r.visitors)}명 · 조회 ${num(r.pv)}회 · 주문 ${r.orders}건</title></rect>`;
    }).join("");
    return `<div class="chart">
      <div class="chart-top"><span class="label">날짜별 방문자 (명)</span><span class="label">최고 ${num(max)}명</span></div>
      <div class="chart-body">
        <div class="chart-axis" aria-hidden="true">${ticks.map((t) => `<span class="label">${num(t)}</span>`).join("")}</div>
        <svg viewBox="0 0 ${w} 100" preserveAspectRatio="none" role="img" aria-label="날짜별 방문자 막대 그래프. 같은 내용이 아래 표에 있습니다.">${lines}${bars}</svg>
        <div class="chart-top chart-days"><span class="label">${md(rows[0].day)}</span><span class="label">${md(rows[rows.length - 1].day)} (오늘)</span></div>
      </div>
    </div>`;
  }

  async function viewStats() {
    const s = await api(`/stats?days=${statsState.days}`);
    const f = s.funnel, t = s.totals;
    const steps = [["방문자", f.visitors], ["상품 상세를 본 사람", f.viewItem], ["장바구니에 담은 사람", f.addToCart], ["주문서를 연 사람", f.beginCheckout], ["결제 완료 주문", f.orders]];
    const fmax = Math.max(...steps.map((x) => x[1]), 1);
    const site = me.siteUrl || "";
    view.innerHTML = `
      <div class="head">
        <div><span class="label">08 / Analytics</span><h1>방문 분석</h1></div>
        <div class="head-actions"><div class="tabs" role="tablist">${[7, 30, 90].map((d) => `<button class="tab ${d === s.days ? "on" : ""}" data-days="${d}" role="tab" aria-selected="${d === s.days}">최근 ${d}일</button>`).join("")}</div></div>
      </div>
      <div class="todo">
        <div><span class="label">방문자</span><b>${num(t.visitors)}</b><small>하루 단위로 센 사람 수의 합</small></div>
        <div><span class="label">페이지 조회</span><b>${num(t.pv)}</b><small>방문자 한 명당 ${t.visitors ? (Math.round((t.pv / t.visitors) * 10) / 10) : 0}쪽</small></div>
        <div><span class="label">주문</span><b>${num(t.orders)}</b><small>방문자 대비 ${pct(t.orders, t.visitors)}</small></div>
        <div><span class="label">매출</span><b>${won(t.sales)}</b><small>결제 완료 · 취소 금액 제외</small></div>
      </div>
      <div class="card">
        ${dayChart(s.daily)}
        <details class="daily"><summary>날짜별 표로 보기</summary>
          <div class="table-wrap"><table>
            <thead><tr><th>날짜</th><th class="num">방문자</th><th class="num">페이지 조회</th><th class="num">주문</th><th class="num">매출</th></tr></thead>
            <tbody>${s.daily.slice().reverse().map((r) => `<tr><td class="mono">${esc(r.day)}</td><td class="num">${num(r.visitors)}</td><td class="num">${num(r.pv)}</td><td class="num">${num(r.orders)}</td><td class="num">${won(r.sales)}</td></tr>`).join("")}</tbody>
          </table></div>
        </details>
      </div>
      <div class="stat-grid">
        <div class="card"><h2>구매 단계</h2>
          <div class="rank funnel">${steps.map(([name, n]) => `
            <span class="rk-name">${name}</span><progress max="${fmax}" value="${n}"></progress><b class="num">${num(n)} <small>${pct(n, f.visitors)}</small></b>`).join("")}</div>
          <p class="hint">비율은 방문자 대비입니다. 어느 단계에서 수가 크게 줄어드는지 보세요.</p>
        </div>
        <div class="card"><h2>유입 경로</h2>${rankList(s.refs, (k) => k)}<p class="hint">그날 처음 들어올 때 거쳐 온 사이트입니다. 주소에 utm_source 를 붙인 링크는 그 이름으로 잡힙니다.</p></div>
        <div class="card"><h2>많이 본 페이지</h2>${rankList(s.pages, (k) => k)}</div>
        <div class="card"><h2>상품별 관심</h2>
          ${s.items.length ? `<div class="table-wrap"><table>
            <thead><tr><th>상품</th><th class="num">상세 조회</th><th class="num">장바구니</th></tr></thead>
            <tbody>${s.items.map((it) => `<tr><td>${esc(it.name)}</td><td class="num">${num(it.views)}</td><td class="num">${num(it.carts)}</td></tr>`).join("")}</tbody>
          </table></div>` : `<p class="hint">아직 기록이 없습니다.</p>`}
        </div>
        <div class="card"><h2>국가</h2>${rankList(s.countries, countryName)}</div>
        <div class="card"><h2>언어 · 기기</h2>
          ${rankList(s.langs, (k) => LANG_PAGE[k] || k)}
          <div class="gap-top">${rankList(s.devices, (k) => DEVICE[k] || k)}</div>
          <h2 class="gap-top">MUSINSA Global 버튼 클릭</h2>
          ${rankList(s.globalClicks, (k) => LANG_PAGE[k] || k)}
        </div>
      </div>
      <div class="card">
        <h2>집계 방식</h2>
        <p class="hint">이 화면은 사이트가 직접 센 숫자입니다. 쿠키를 쓰지 않고, 같은 날 같은 기기 · 같은 인터넷 주소는 한 명으로 셉니다(주소 자체는 저장하지 않습니다). 검색 로봇과 광고 차단 프로그램을 쓰는 방문은 빠지므로 다른 분석 도구의 숫자와 조금 다를 수 있습니다.</p>
        <p class="hint">내 방문을 빼려면 쓰는 브라우저마다 한 번씩 <a href="${esc(site)}/?notrack=1" target="_blank" rel="noopener">이 주소</a>를 열어 두세요. 되돌리려면 <a href="${esc(site)}/?notrack=0" target="_blank" rel="noopener">이 주소</a>.</p>
        <p class="hint">검색어 · 체류 시간 · 연령대 같은 더 자세한 분석 : <a href="https://analytics.google.com/" target="_blank" rel="noopener">Google Analytics ↗</a> · <a href="https://analytics.naver.com/" target="_blank" rel="noopener">네이버 애널리틱스 ↗</a> · <a href="https://search.google.com/search-console" target="_blank" rel="noopener">Search Console ↗</a> · <a href="https://searchadvisor.naver.com/" target="_blank" rel="noopener">네이버 서치어드바이저 ↗</a></p>
      </div>`;
    view.querySelectorAll("[data-days]").forEach((b) => b.addEventListener("click", () => { statsState.days = Number(b.dataset.days); viewStats(); }));
  }

  // ---------- 주문 목록 ----------

  const orderState = { tab: "toship", q: "", page: 1 };
  const TABS = [["toship", "발송 대기"], ["waiting", "입금 대기"], ["shipped", "발송 완료"], ["canceled", "취소 · 환불"], ["all", "전체"]];

  async function viewOrders() {
    const [sum, list] = await Promise.all([refreshBadges(), api(`/orders?tab=${orderState.tab}&q=${encodeURIComponent(orderState.q)}&page=${orderState.page}`)]);
    const s = sum || {};
    view.innerHTML = `
      <div class="head">
        <div><span class="label">01 / Orders</span><h1>주문관리</h1></div>
        <div class="head-actions"><a class="pill sm" href="${API}/orders.csv?tab=${orderState.tab}">엑셀(CSV)로 내려받기</a></div>
      </div>
      <div class="todo">
        <div class="${s.toShip ? "hot" : ""}"><span class="label">발송할 주문</span><b>${s.toShip || 0}</b><small>결제 완료 · 송장 미입력</small></div>
        <div><span class="label">입금 대기</span><b>${s.waiting || 0}</b><small>가상계좌</small></div>
        <div class="${s.returns ? "hot" : ""}"><span class="label">반품 접수</span><b>${s.returns || 0}</b><small>확인 필요</small></div>
        <div><span class="label">이번 달 매출</span><b>${won(s.monthSales)}</b><small>주문 ${s.monthOrders || 0}건 · 취소 금액 제외</small></div>
      </div>
      <div class="bar">
        <div class="tabs" role="tablist">${TABS.map(([k, t]) => `<button class="tab ${k === list.tab ? "on" : ""}" data-tab="${k}" role="tab" aria-selected="${k === list.tab}">${t} <span>${list.counts[k]}</span></button>`).join("")}</div>
        <input class="search" id="orderSearch" type="search" placeholder="주문번호 · 이름 · 연락처" aria-label="주문 검색" value="${esc(orderState.q)}">
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>주문번호</th><th>결제 시각</th><th>주문자</th><th>품목</th><th class="hide-s">결제 수단</th><th class="num">금액</th><th>상태</th></tr></thead>
        <tbody>${list.orders.map((o) => `
          <tr class="go" data-go="order/${esc(o.orderId)}" tabindex="0">
            <td class="mono">${esc(o.orderId)}</td>
            <td>${when(o.approvedAt)}</td>
            <td>${esc(o.buyer.name)}<div class="sub">${esc(phone(o.buyer.phone))}</div></td>
            <td>${esc(o.orderName)}<div class="sub">${o.items.length ? itemText(o.items[0]) + (o.items.length > 1 ? " …" : "") : ""}</div></td>
            <td class="hide-s">${esc(o.method || "—")}</td>
            <td class="num">${won(o.amount)}${o.canceledAmount ? `<div class="sub">취소 ${won(o.canceledAmount)}</div>` : ""}</td>
            <td>${stTag(ORDER_ST, o.status)}</td>
          </tr>`).join("")}</tbody>
      </table></div>
      ${list.orders.length ? "" : `<p class="empty">${orderState.q ? "찾는 주문이 없습니다." : "이 상태의 주문이 없습니다."}</p>`}
      <div class="more">${list.page > 1 ? `<button class="pill sm" data-page="${list.page - 1}">← 이전</button> ` : ""}${list.hasMore ? `<button class="pill sm" data-page="${list.page + 1}">다음 →</button>` : ""}</div>`;

    view.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { orderState.tab = b.dataset.tab; orderState.page = 1; viewOrders(); }));
    view.querySelectorAll("[data-page]").forEach((b) => b.addEventListener("click", () => { orderState.page = Number(b.dataset.page); viewOrders(); }));
    let timer;
    $("orderSearch").addEventListener("input", (e) => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        orderState.q = e.target.value.trim(); orderState.page = 1;
        await viewOrders();
        const el = $("orderSearch"); el.focus(); el.setSelectionRange(el.value.length, el.value.length);
      }, 350);
    });
  }

  // ---------- 주문 상세 ----------

  async function viewOrder(id) {
    const { order: o, returns } = await api("/orders/" + encodeURIComponent(id));
    const left = o.amount - o.canceledAmount;
    const canShip = o.status === "PAID" || o.status === "SHIPPED";
    const canCancel = ["PAID", "WAITING_DEPOSIT", "SHIPPED"].includes(o.status) && left > 0;
    const isVA = o.method === "가상계좌";
    const step = (cls, text) => `<li class="${cls}">${text}</li>`;
    const steps = [
      step("done", `주문 접수 · ${when(o.createdAt)}`),
      o.status === "WAITING_DEPOSIT" ? step("now", "입금 대기") : step(o.approvedAt ? "done" : "", o.approvedAt ? `결제 완료 · ${when(o.approvedAt)}` : "결제 완료"),
      o.status === "CANCELED" ? step("now", "취소 · 환불 완료") : step(o.status === "PAID" ? "now" : o.status === "SHIPPED" ? "done" : "", "발송 대기"),
      o.status === "CANCELED" ? "" : step(o.status === "SHIPPED" ? "done" : "", o.shippedAt ? `발송 완료 · ${when(o.shippedAt)}` : "발송 완료"),
    ].join("");

    view.innerHTML = `
      <div class="head">
        <div><a class="label back" href="#orders">← 주문 목록</a><h1>${esc(o.orderId)}</h1></div>
        <div class="head-actions">${stTag(ORDER_ST, o.status)}</div>
      </div>
      <div class="split">
        <div>
          <div class="card">
            <h2>품목</h2>
            <div class="table-wrap"><table><tbody>${o.items.map((it) => `
              <tr><td>${esc(it.name)}<div class="sub">${esc(it.color)} / ${esc(it.size)}</div></td><td class="num">× ${it.qty}</td><td class="num">${won(it.unitPrice * it.qty)}</td></tr>`).join("")}
            </tbody></table></div>
            <div class="total"><span>결제 금액 <span class="sub">· ${esc(o.method || "결제 전")} · 배송비 무료</span></span><b>${won(o.amount)}</b></div>
            ${o.cancels.map((c) => `<p class="hint">취소 ${won(c.amount)} · ${when(c.at)} · ${esc(c.reason || "")}</p>`).join("")}
            ${o.canceledAmount ? `<p class="hint">남은 결제 금액 : <b>${won(left)}</b></p>` : ""}
            ${o.virtualAccount ? `<p class="hint">입금 계좌 : ${esc(o.virtualAccount.bank)} ${esc(o.virtualAccount.accountNumber)} · 기한 ${when(o.virtualAccount.dueDate)}</p>` : ""}
          </div>
          <div class="card" ${canShip ? "" : "hidden"}>
            <h2>발송 처리</h2>
            <div class="row2">
              <div class="field"><label class="label" for="carrier">택배사</label><select class="in" id="carrier">${me.carriers.map((c) => `<option ${c === o.carrier ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
              <div class="field"><label class="label" for="track">송장 번호</label><input class="in" id="track" inputmode="numeric" placeholder="숫자만 입력" value="${esc(o.trackingNo || "")}"></div>
            </div>
            <label class="check"><input type="checkbox" id="shipNotify" checked> 고객에게 발송 안내 보내기 (메일 · 알림톡)</label>
            <button class="pill solid" id="shipBtn">${o.status === "SHIPPED" ? "송장 정보 고치기" : "발송 완료로 바꾸기"}</button>
            <p class="hint">무신사와 재고를 함께 쓰므로, 발송한 수량만큼 무신사 파트너센터 재고도 빼 주세요.</p>
            <p class="msg" id="shipMsg"></p>
          </div>
          <div class="card">
            <h2>메모 (관리자만 봄)</h2>
            <textarea class="in" id="memo" placeholder="예 : 12. 17 오전 출고 예정" maxlength="1000">${esc(o.memo)}</textarea>
            <div class="gap-top"><button class="pill sm" id="memoBtn">메모 저장</button></div>
          </div>
          ${returns.length ? `<div class="card"><h2>이 주문의 교환 · 반품</h2>${returns.map((r) => `<p>${stTag(RETURN_ST, r.status)} <span class="mono">${esc(r.returnId)}</span> · ${r.type === "RETURN" ? "반품" : "교환"} · ${esc(REASON[r.reason] || r.reason)} <a href="#returns">보기</a></p>`).join("")}</div>` : ""}
        </div>
        <aside>
          <div class="card"><h2>진행 상태</h2><ol class="steps">${steps}</ol></div>
          <div class="card">
            <h2>주문자</h2>
            <dl class="kv"><dt>이름</dt><dd>${esc(o.buyer.name)}</dd><dt>연락처</dt><dd>${esc(phone(o.buyer.phone))}</dd><dt>이메일</dt><dd>${esc(o.buyer.email)}</dd></dl>
          </div>
          <div class="card">
            <h2>배송지</h2>
            <dl class="kv"><dt>주소</dt><dd id="addr">(${esc(o.shipping.zip)}) ${esc(o.shipping.addr1)} ${esc(o.shipping.addr2)}</dd><dt>메모</dt><dd>${esc(o.shipping.memo || "—")}</dd></dl>
            <div class="gap-top"><button class="pill sm" id="copyAddr">이름 · 연락처 · 주소 복사</button></div>
          </div>
          <div class="card" ${canCancel ? "" : "hidden"}>
            <h2>취소 · 환불</h2>
            <div class="field"><label class="label" for="cancelAmt">취소 금액 (원)</label><input class="in" id="cancelAmt" inputmode="numeric" value="${left}"><p class="hint">전액이면 그대로 두세요. 남은 결제 금액 ${won(left)}</p></div>
            <div class="field"><label class="label" for="cancelReason">사유</label><input class="in" id="cancelReason" maxlength="200" placeholder="예 : 고객 요청"></div>
            ${isVA ? `<div class="field"><span class="label">환불 받을 계좌 (가상계좌 결제)</span>
              <input class="in" id="rfBank" placeholder="은행 코드 (토스 문서의 은행 코드)">
              <input class="in gap-top" id="rfNum" inputmode="numeric" placeholder="계좌 번호">
              <input class="in gap-top" id="rfName" placeholder="예금주"></div>` : ""}
            <button class="pill sm danger" id="cancelBtn">취소하고 환불하기</button>
            <p class="hint">토스페이먼츠로 바로 환불 요청됩니다. 되돌릴 수 없습니다.</p>
            <p class="msg err" id="cancelMsg"></p>
          </div>
        </aside>
      </div>`;

    if (canShip) $("shipBtn").addEventListener("click", async () => {
      const msg = $("shipMsg"); msg.className = "msg"; msg.textContent = "";
      try {
        await api(`/orders/${o.orderId}/ship`, { method: "POST", body: { carrier: $("carrier").value, trackingNo: $("track").value, notify: $("shipNotify").checked } });
        toast("발송 완료로 바꿨습니다.");
        viewOrder(id); refreshBadges();
      } catch (e) { msg.className = "msg err"; msg.textContent = e.message; }
    });
    $("memoBtn").addEventListener("click", async () => {
      try { await api(`/orders/${o.orderId}/memo`, { method: "POST", body: { memo: $("memo").value } }); toast("메모를 저장했습니다."); }
      catch (e) { toast(e.message, true); }
    });
    $("copyAddr").addEventListener("click", async () => {
      const text = `${o.buyer.name}\t${phone(o.buyer.phone)}\t(${o.shipping.zip}) ${o.shipping.addr1} ${o.shipping.addr2}`.trim();
      try { await navigator.clipboard.writeText(text); toast("복사했습니다."); } catch (e) { toast("복사하지 못했습니다. 직접 선택해 복사해 주세요.", true); }
    });
    if (canCancel) $("cancelBtn").addEventListener("click", async (e) => {
      const amount = Number($("cancelAmt").value.replace(/\D/g, ""));
      const msg = $("cancelMsg"); msg.textContent = "";
      if (!amount || amount > left) { msg.textContent = ERRORS.BAD_CANCEL_AMOUNT; return; }
      if (!confirmTwice(e.currentTarget)) return;
      const body = { amount, reason: $("cancelReason").value.trim() || "관리자 취소" };
      if (isVA) body.refundAccount = { bank: $("rfBank").value.trim(), accountNumber: $("rfNum").value, holderName: $("rfName").value.trim() };
      try { await api(`/orders/${o.orderId}/cancel`, { method: "POST", body }); toast("취소 · 환불을 요청했습니다."); viewOrder(id); refreshBadges(); }
      catch (err) { msg.textContent = err.message; }
    });
  }

  // ---------- 교환 · 반품 ----------

  async function viewReturns() {
    const { returns } = await api("/returns");
    view.innerHTML = `
      <div class="head"><div><span class="label">03 / Returns</span><h1>교환 · 반품</h1></div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>접수번호</th><th>접수일</th><th>주문</th><th>유형 · 사유</th><th>품목</th><th>상태</th><th></th></tr></thead>
        <tbody>${returns.map((r) => {
          const open = r.status === "RECEIVED" || r.status === "APPROVED";
          const acct = r.refundAccount ? `<div class="sub">환불 계좌 : ${esc(r.refundAccount.bank)} ${esc(r.refundAccount.number)} ${esc(r.refundAccount.holder)}</div>` : "";
          return `<tr>
            <td class="mono">${esc(r.returnId)}</td>
            <td>${when(r.createdAt)}</td>
            <td><a class="mono" href="#order/${esc(r.orderId)}">${esc(r.orderId)}</a><div class="sub">${esc(r.order.buyer.name)} · ${esc(r.order.method || "")}</div></td>
            <td>${r.type === "RETURN" ? "반품" : "교환"}<div class="sub">${esc(REASON[r.reason] || r.reason)}${r.reason === "CHANGE_OF_MIND" && r.type === "RETURN" ? ` · 배송비 ${won(me.returnShippingFee)} 차감` : ""}</div>${r.detail ? `<div class="sub">“${esc(r.detail)}”</div>` : ""}${acct}</td>
            <td>${r.items.map((it) => `${esc(it.name)}<div class="sub">${itemText(it)}${it.exchangeSize ? " → " + esc(it.exchangeSize) : ""}</div>`).join("")}</td>
            <td>${stTag(RETURN_ST, r.status)}</td>
            <td><div class="acts">${open ? `
              ${r.status === "RECEIVED" ? `<button class="pill sm" data-ret="${esc(r.returnId)}" data-set="APPROVED">승인</button>` : ""}
              ${r.type === "EXCHANGE" ? `<button class="pill sm" data-ret="${esc(r.returnId)}" data-set="EXCHANGED">교환 완료</button>` : `
                <input class="in" inputmode="numeric" value="${r.suggestedRefund}" aria-label="환불 금액" id="amt-${esc(r.returnId)}">
                <button class="pill sm danger" data-refund="${esc(r.returnId)}">환불</button>`}
              <button class="pill sm" data-ret="${esc(r.returnId)}" data-set="REJECTED">거절</button>` : ""}</div></td>
          </tr>`; }).join("")}</tbody>
      </table></div>
      ${returns.length ? `<p class="hint">환불 금액은 품목 금액에서 단순 변심 왕복 배송비를 뺀 값이 미리 들어갑니다. 상품을 받아 확인한 뒤 환불해 주세요.</p>` : `<p class="empty">접수된 교환 · 반품이 없습니다.</p>`}`;

    view.querySelectorAll("[data-ret]").forEach((b) => b.addEventListener("click", async () => {
      try { await api(`/returns/${b.dataset.ret}/status`, { method: "POST", body: { status: b.dataset.set } }); toast("바꿨습니다."); viewReturns(); refreshBadges(); }
      catch (e) { toast(e.message, true); }
    }));
    view.querySelectorAll("[data-refund]").forEach((b) => b.addEventListener("click", async (e) => {
      const amount = Number($("amt-" + b.dataset.refund).value.replace(/\D/g, ""));
      if (!amount) { toast("환불 금액을 입력해 주세요.", true); return; }
      if (!confirmTwice(e.currentTarget)) return;
      try { await api(`/returns/${b.dataset.refund}/refund`, { method: "POST", body: { amount } }); toast("환불을 요청했습니다."); viewReturns(); refreshBadges(); }
      catch (err) { toast(err.message, true); }
    }));
  }

  // ---------- 상품 목록 ----------

  let productTab = "all";
  const allSoldOut = (p) => Object.keys(p.colors).every((c) => p.sizes.every((s) => (p.soldOut[c] || []).includes(s)));
  function stockText(p) {
    const colors = Object.keys(p.colors);
    const full = colors.filter((c) => p.sizes.every((s) => (p.soldOut[c] || []).includes(s)));
    const some = colors.filter((c) => (p.soldOut[c] || []).length && !full.includes(c));
    if (full.length === colors.length) return ["없음", ""];
    if (!full.length && !some.length) return ["전 사이즈", ""];
    return ["일부 품절", [...full.map((c) => c + " 전 사이즈"), ...some.map((c) => c + " " + p.soldOut[c].join("·"))].join(", ") + " 품절"];
  }
  function productState(p, today) {
    if (p.status === "HIDDEN") return ["off", "숨김", "hidden"];
    if (p.limitedUntil && today > p.limitedUntil) return ["off", "판매 종료", "soldout"];
    if (allSoldOut(p)) return ["off", "품절", "soldout"];
    return ["ok", "판매 중", "active"];
  }
  function daysLeft(until, today) {
    return Math.round((Date.parse(until) - Date.parse(today)) / 86400000);
  }

  async function viewProducts() {
    const { products, today } = await api("/products");
    const withState = products.map((p) => ({ p, st: productState(p, today) }));
    const n = (k) => withState.filter((x) => k === "all" || x.st[2] === k).length;
    const tabs = [["all", "전체"], ["active", "판매 중"], ["soldout", "품절 · 종료"], ["hidden", "숨김"]];
    view.innerHTML = `
      <div class="head">
        <div><span class="label">02 / Products</span><h1>상품관리</h1></div>
        <div class="head-actions"><a class="pill solid" href="#product/new">+ 상품 추가</a></div>
      </div>
      <div class="bar"><div class="tabs">${tabs.map(([k, t]) => `<button class="tab ${k === productTab ? "on" : ""}" data-ptab="${k}">${t} <span>${n(k)}</span></button>`).join("")}</div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>상품</th><th class="hide-s">분류</th><th class="num">가격</th><th>재고</th><th class="hide-s">한정 판매</th><th>상태</th></tr></thead>
        <tbody>${withState.filter((x) => productTab === "all" || x.st[2] === productTab).map(({ p, st }) => {
          const [stock, stockSub] = stockText(p);
          const d = p.limitedUntil ? daysLeft(p.limitedUntil, today) : null;
          return `<tr class="go" data-go="product/${esc(p.id)}" tabindex="0">
            <td><div class="cell-prod"><img class="thumb" src="${esc(imgUrl(p.cardFront))}" alt="" loading="lazy"><div>${esc(p.name)}<div class="sub">${esc(Object.keys(p.colors).join(" · "))} / ${esc(p.sizes.join(" "))}</div></div></div></td>
            <td class="hide-s">${p.category === "artwork" ? "Artwork" : "Basic"}</td>
            <td class="num">${won(p.price)}</td>
            <td>${stock}${stockSub ? `<div class="sub">${esc(stockSub)}</div>` : ""}</td>
            <td class="hide-s">${p.limitedUntil ? `${esc(p.limitedUntil.slice(5).replace("-", ". "))} 종료 <span class="sub">(${d >= 0 ? d + "일 남음" : "지남"})</span>` : "—"}</td>
            <td><span class="st ${st[0]}">${st[1]}</span></td>
          </tr>`; }).join("")}</tbody>
      </table></div>
      ${products.length ? "" : `<p class="empty">상품이 없습니다. "+ 상품 추가"로 시작하세요.</p>`}`;
    view.querySelectorAll("[data-ptab]").forEach((b) => b.addEventListener("click", () => { productTab = b.dataset.ptab; viewProducts(); }));
  }

  // ---------- 상품 편집 ----------

  let ed = null;   // 편집 중인 상품 (화면 상태)

  function blankProduct() {
    return { isNew: true, id: "", name: "", subtitle: "", price: "", category: "basic", badge: "", material: "면(코튼) 100% · 20수 싱글 원단",
      sizes: ["S", "M", "L"], colors: [{ name: "화이트", images: [], desc: "" }], commonDesc: "", cardFront: "", cardBack: "", soldOut: {},
      sizeChart: "sp", detail: {}, i18n: { en: {}, ja: {} }, musinsaNo: "", limitedUntil: "", status: "HIDDEN", sort: 0 };
  }
  function toEditor(p) {
    return { isNew: false, id: p.id, name: p.name, subtitle: p.subtitle, price: String(p.price), category: p.category, badge: p.badge, material: p.material,
      sizes: p.sizes.slice(), colors: Object.keys(p.colors).map((c) => ({ name: c, images: p.colors[c].slice(), desc: p.desc[c] || "" })),
      commonDesc: p.desc["*"] || "", cardFront: p.cardFront, cardBack: p.cardBack,
      soldOut: Object.fromEntries(Object.keys(p.colors).map((c) => [c, (p.soldOut[c] || []).slice()])),
      sizeChart: p.sizeChart, detail: { ...p.detail }, i18n: { en: { ...((p.i18n || {}).en || {}) }, ja: { ...((p.i18n || {}).ja || {}) } }, musinsaNo: p.musinsaNo, limitedUntil: p.limitedUntil, status: p.status, sort: p.sort };
  }
  function fromEditor() {
    const colors = {}, soldOut = {}, desc = {};
    if (ed.commonDesc.trim()) desc["*"] = ed.commonDesc.trim();
    ed.colors.forEach((c) => {
      const name = c.name.trim();
      colors[name] = c.images;
      soldOut[name] = (ed.soldOut[c.name] || []).filter((s) => ed.sizes.includes(s));
      if (c.desc.trim()) desc[name] = c.desc.trim();
    });
    return { id: ed.id.trim(), name: ed.name, subtitle: ed.subtitle, price: Number(String(ed.price).replace(/\D/g, "")), category: ed.category, badge: ed.badge,
      material: ed.material, sizes: ed.sizes, colors, cardFront: ed.cardFront, cardBack: ed.cardBack, soldOut, desc, sizeChart: ed.sizeChart,
      detail: ed.detail, i18n: ed.i18n, musinsaNo: ed.musinsaNo.trim(), limitedUntil: ed.limitedUntil, status: ed.status, sort: Number(ed.sort) || 0 };
  }

  async function viewProduct(id) {
    ed = id === "new" ? blankProduct() : toEditor((await api("/products/" + encodeURIComponent(id))).product);
    renderProduct();
  }

  function renderColors() {
    return ed.colors.map((c, ci) => `
      <div class="color-block">
        <div class="color-head">
          <label class="label" for="cname${ci}">색상 이름</label>
          <input class="in" id="cname${ci}" data-cname="${ci}" value="${esc(c.name)}" maxlength="12">
          ${ed.colors.length > 1 ? `<button class="pill sm danger" data-cdel="${ci}">색상 삭제</button>` : ""}
        </div>
        <div class="imgs">
          ${c.images.map((src, ii) => `
            <figure>
              <div class="pic"><img src="${esc(imgUrl(src))}" alt="" loading="lazy">
                ${src === ed.cardFront ? `<span class="tag">대표</span>` : ""}${src === ed.cardBack ? `<span class="tag">뒷면</span>` : ""}</div>
              <div class="tools">
                <button type="button" data-img="${ci}:${ii}:left" title="앞으로" aria-label="앞으로">←</button>
                <button type="button" data-img="${ci}:${ii}:right" title="뒤로" aria-label="뒤로">→</button>
                <button type="button" data-img="${ci}:${ii}:front" title="카드 대표 사진으로">대표</button>
                <button type="button" data-img="${ci}:${ii}:back" title="카드에 마우스를 올렸을 때 사진으로">뒷면</button>
                <button type="button" data-img="${ci}:${ii}:del" title="삭제" aria-label="삭제">✕</button>
              </div>
            </figure>`).join("")}
          <button type="button" class="drop" data-add="${ci}" aria-label="${esc(c.name)} 사진 추가">+</button>
        </div>
        <div class="field gap-top"><label class="label" for="cdesc${ci}">이 색상만의 설명 (비우면 공통 설명 사용)</label><textarea class="in short" id="cdesc${ci}" data-cdesc="${ci}" maxlength="1000">${esc(c.desc)}</textarea></div>
      </div>`).join("");
  }

  function renderStock() {
    return `<table class="stock"><thead><tr><th>색상</th>${ed.sizes.map((s) => `<th>${esc(s)}</th>`).join("")}</tr></thead><tbody>
      ${ed.colors.map((c, ci) => `<tr><td>${esc(c.name)}</td>${ed.sizes.map((s) => {
        const so = (ed.soldOut[c.name] || []).includes(s);
        return `<td><span class="tog"><button type="button" class="${so ? "" : "on"}" data-stock="${ci}:${esc(s)}:0">판매</button><button type="button" class="${so ? "on out" : ""}" data-stock="${ci}:${esc(s)}:1">품절</button></span></td>`;
      }).join("")}</tr>`).join("")}</tbody></table>`;
  }

  function renderPreview() {
    const price = Number(String(ed.price).replace(/\D/g, "")) || 0;
    const first = ed.cardFront || (ed.colors[0] && ed.colors[0].images[0]) || "";
    return `<div class="box">${first ? `<img src="${esc(imgUrl(first))}" alt="">` : ""}
        ${ed.badge ? `<span class="bdg">${esc(ed.badge)}</span>` : ""}
        ${ed.limitedUntil ? `<span class="lim">한정 판매 · ${esc(ed.limitedUntil.replace(/-/g, ". "))} 종료 예정</span>` : ""}</div>
      <div class="pname">${esc(ed.name || "상품 이름")}</div><div class="psub">${esc(ed.subtitle)}</div><div class="pprice">${won(price)}</div>`;
  }

  const LANGS = [["ko", "한국어"], ["en", "English"], ["ja", "日本語"], ["zh", "中文"]];
  // 상세 이미지 줄 : 보기 · + · 수정 · 삭제 버튼은 늘 보이고, 사진이 없으면 + 만 눌린다
  function renderDetail() {
    return LANGS.map(([l, t]) => {
      const has = !!ed.detail[l], off = (on) => (on ? "" : " disabled");
      return `<div class="detail-row"><span>${t}</span><span class="path">${has ? esc(ed.detail[l]) : "없음"}</span>
      <span class="sq-group">
        <button type="button" class="sq" data-dview="${l}"${off(has)}>보기</button>
        <button type="button" class="sq plus" data-dadd="${l}" aria-label="${t} 상세 이미지 올리기" title="올리기"${off(!has)}>+</button>
        <button type="button" class="sq" data-dadd="${l}"${off(has)}>수정</button>
        <button type="button" class="sq danger" data-ddel="${l}"${off(has)}>삭제</button>
      </span></div>`;
    }).join("");
  }

  // 사진 크게 보기 (긴 상세 이미지는 안에서 스크롤)
  function showImage(src, title) {
    const box = document.createElement("div");
    box.className = "viewer";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", title);
    box.innerHTML = `<div class="viewer-bar"><span>${esc(title)}</span><button type="button" class="sq">닫기</button></div><div class="viewer-body"><img src="${esc(src)}" alt=""></div>`;
    const close = () => { box.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    box.addEventListener("click", (e) => { if (!e.target.closest("img")) close(); });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(box);
    box.querySelector("button").focus();
  }

  function renderProduct() {
    const opt = (v, t, cur) => `<option value="${v}" ${v === cur ? "selected" : ""}>${t}</option>`;
    view.innerHTML = `
      <div class="head">
        <div><a class="label back" href="#products">← 상품 목록</a><h1>${ed.isNew ? "상품 추가" : "상품 편집"}</h1></div>
        <div class="head-actions"><button class="pill" data-save="HIDDEN">숨김으로 저장</button><button class="pill solid" data-save="ACTIVE">저장하고 스토어에 반영</button></div>
      </div>
      <p class="msg err" id="saveMsg" role="alert"></p>
      <div class="split">
        <div>
          <div class="card">
            <h2>기본 정보</h2>
            <div class="field"><label class="label" for="pname">상품 이름</label><input class="in" id="pname" data-f="name" value="${esc(ed.name)}" maxlength="80" placeholder="[BASIC] 상품 이름"></div>
            <div class="field"><label class="label" for="pid">상품 주소 (id)</label><input class="in" id="pid" data-f="id" value="${esc(ed.id)}" maxlength="60" ${ed.isNew ? "" : "disabled"} placeholder="essential-logo-tee">
              <p class="hint">${ed.isNew ? "영문 소문자 · 숫자 · 하이픈. 스토어 링크(Shop.html?p=…)에 쓰이며 만든 뒤에는 바꿀 수 없습니다." : "링크에 쓰이는 값이라 바꿀 수 없습니다."}</p></div>
            <div class="field"><label class="label" for="psub">한 줄 설명</label><input class="in" id="psub" data-f="subtitle" value="${esc(ed.subtitle)}" maxlength="120"></div>
            <div class="row2">
              <div class="field"><label class="label" for="pprice">가격 (원)</label><input class="in" id="pprice" data-f="price" inputmode="numeric" value="${esc(ed.price)}"></div>
              <div class="field"><label class="label" for="pcat">분류</label><select class="in" id="pcat" data-f="category">${opt("basic", "Basic", ed.category)}${opt("artwork", "Artwork", ed.category)}</select></div>
            </div>
            <div class="row2">
              <div class="field"><label class="label" for="pbadge">카드 뱃지</label><select class="in" id="pbadge" data-f="badge">${opt("", "없음", ed.badge)}${opt("NEW", "NEW", ed.badge)}${opt("LIMITED", "LIMITED", ed.badge)}</select></div>
              <div class="field"><label class="label" for="psizes">사이즈 (쉼표로 구분)</label><input class="in" id="psizes" value="${esc(ed.sizes.join(", "))}"></div>
            </div>
            <div class="field"><label class="label" for="pmat">소재 (상품 정보 표에 표시)</label><input class="in" id="pmat" data-f="material" value="${esc(ed.material)}" maxlength="120"></div>
            <div class="field"><label class="label" for="pdesc">상세 설명 — 공통</label><textarea class="in" id="pdesc" data-f="commonDesc" maxlength="1000" placeholder="한 줄에 한 항목씩 적습니다">${esc(ed.commonDesc)}</textarea>
              <p class="hint">한 줄이 스토어의 "•" 한 항목이 됩니다. 오버핏 · 원단 · 프린팅 같은 공통 안내는 스토어가 자동으로 붙입니다.</p></div>
            <div class="field"><label class="label" for="pchart">사이즈표</label><select class="in" id="pchart" data-f="sizeChart">${opt("sp", "기본 사이즈표", ed.sizeChart)}${opt("youth", "Youth 사이즈표", ed.sizeChart)}${opt("", "표시 안 함", ed.sizeChart)}</select></div>
          </div>
          <div class="card">
            <h2>영문 · 일본어 페이지</h2>
            ${[["en", "English"], ["ja", "日本語"]].map(([l, label]) => `
            <div class="field"><label class="label" for="tsub${l}">${label} — 한 줄 설명</label><input class="in" id="tsub${l}" data-tr="${l}.subtitle" lang="${l}" value="${esc(ed.i18n[l].subtitle || "")}" maxlength="160"></div>
            <div class="field"><label class="label" for="tmat${l}">${label} — 소재</label><input class="in" id="tmat${l}" data-tr="${l}.material" lang="${l}" value="${esc(ed.i18n[l].material || "")}" maxlength="160"></div>
            <div class="field"><label class="label" for="tdesc${l}">${label} — 상세 설명</label><textarea class="in" id="tdesc${l}" data-tr="${l}.desc" lang="${l}" maxlength="1500" placeholder="한 줄에 한 항목씩 적습니다">${esc(ed.i18n[l].desc || "")}</textarea></div>`).join("")}
            <p class="hint">영문(/en/) · 일본어(/ja/) 스토어에 보이는 글입니다. 비워 두면 그 칸은 한국어로 보입니다. 상품 이름과 가격은 세 언어가 같고, 색상 이름은 자동으로 바뀝니다. 해외 손님의 구매는 MUSINSA Global 로 연결됩니다.</p>
          </div>
          <div class="card">
            <h2>사진 · 색상</h2>
            <div id="colorsBox">${renderColors()}</div>
            <div class="gap-top"><button type="button" class="pill sm" id="addColor">+ 색상 추가</button></div>
            <p class="hint">←/→ 로 순서를 바꿉니다. 이 순서대로 상세 화면에 보이고, "대표"와 "뒷면"으로 고른 사진이 스토어 카드에 쓰입니다. 흰 배경 정사각 사진 권장(올릴 때 긴 변 1400px로 줄입니다).</p>
          </div>
          <div class="card">
            <h2>옵션 · 재고</h2>
            <div class="table-wrap" id="stockBox">${renderStock()}</div>
            <p class="hint">무신사와 재고를 함께 쓰므로, 한쪽에서 다 팔리면 여기서 품절로 바꿔 주세요. 품절 표시는 저장해야 스토어에 반영됩니다.</p>
          </div>
          <div class="card">
            <h2>상세 이미지 (상세 화면 아래 긴 이미지)</h2>
            <div id="detailBox">${renderDetail()}</div>
            <p class="hint">언어가 둘 이상이면 스토어에 언어 버튼이 생깁니다. 파일 하나에 1.5MB까지.</p>
          </div>
        </div>
        <aside>
          <div class="card">
            <h2>판매 상태</h2>
            <div class="field"><select class="in" data-f="status" aria-label="판매 상태">${opt("ACTIVE", "판매 중", ed.status)}${opt("HIDDEN", "숨김 (스토어에 안 보임)", ed.status)}</select></div>
            <div class="field"><label class="label" for="plimit">한정 판매 종료일</label><input class="in" id="plimit" data-f="limitedUntil" type="date" value="${esc(ed.limitedUntil)}"><p class="hint">이 날까지 팔고, 지나면 자동으로 주문이 막힙니다. 비워 두면 계속 판매.</p></div>
            <div class="field"><label class="label" for="psort">목록 순서</label><input class="in" id="psort" data-f="sort" inputmode="numeric" value="${esc(ed.sort)}"><p class="hint">숫자가 작을수록 스토어에서 앞에 나옵니다.</p></div>
          </div>
          <div class="card"><h2>스토어 카드 미리 보기</h2><div class="preview" id="previewBox">${renderPreview()}</div></div>
          <div class="card">
            <h2>연결</h2>
            <div class="field"><label class="label" for="pmus">무신사 상품 번호</label><input class="in" id="pmus" data-f="musinsaNo" inputmode="numeric" value="${esc(ed.musinsaNo)}" placeholder="없으면 비워 두기"><p class="hint">입력하면 상세 화면에 "무신사에서 후기 보기"가 나옵니다.</p></div>
          </div>
          ${ed.isNew ? "" : `<button type="button" class="pill sm danger" id="delProduct">이 상품 삭제</button><p class="hint">지난 주문 기록은 남습니다. 잠시 내릴 때는 삭제 대신 "숨김"을 쓰세요.</p>`}
        </aside>
      </div>`;
  }

  const redraw = (...parts) => {
    if (parts.includes("colors")) $("colorsBox").innerHTML = renderColors();
    if (parts.includes("stock")) $("stockBox").innerHTML = renderStock();
    if (parts.includes("detail")) $("detailBox").innerHTML = renderDetail();
    $("previewBox").innerHTML = renderPreview();
  };

  // 상품 편집 화면의 입력 · 버튼 (화면을 다시 그려도 유지되도록 view 에 한 번만 건다)
  view.addEventListener("input", (e) => {
    if (!ed || !$("previewBox")) return;
    const t = e.target;
    if (t.dataset.f) { ed[t.dataset.f] = t.value; redraw(); }
    else if (t.id === "psizes") {
      ed.sizes = [...new Set(t.value.split(",").map((s) => s.trim()).filter(Boolean))];
      redraw("stock");
    } else if (t.dataset.cname !== undefined) {
      const c = ed.colors[Number(t.dataset.cname)];
      ed.soldOut[t.value] = ed.soldOut[c.name] || [];
      if (t.value !== c.name) delete ed.soldOut[c.name];
      c.name = t.value;
      redraw("stock");
    } else if (t.dataset.cdesc !== undefined) ed.colors[Number(t.dataset.cdesc)].desc = t.value;
    else if (t.dataset.tr) { const [l, k] = t.dataset.tr.split("."); ed.i18n[l][k] = t.value; }
  });

  let pickTarget = null;   // 사진 고르기 창이 닫힌 뒤 어디에 넣을지
  view.addEventListener("click", async (e) => {
    if (!ed || !$("previewBox")) return;
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.img) {
      const [ci, ii, act] = b.dataset.img.split(":");
      const imgs = ed.colors[Number(ci)].images, i = Number(ii), src = imgs[i];
      if (act === "left" && i > 0) [imgs[i - 1], imgs[i]] = [imgs[i], imgs[i - 1]];
      if (act === "right" && i < imgs.length - 1) [imgs[i + 1], imgs[i]] = [imgs[i], imgs[i + 1]];
      if (act === "front") ed.cardFront = src;
      if (act === "back") ed.cardBack = src;
      if (act === "del") { imgs.splice(i, 1); if (ed.cardFront === src) ed.cardFront = ""; if (ed.cardBack === src) ed.cardBack = ""; }
      redraw("colors");
    } else if (b.dataset.add !== undefined) { pickTarget = { color: Number(b.dataset.add) }; $("filePick").multiple = true; $("filePick").click(); }
    else if (b.dataset.dview) { showImage(imgUrl(ed.detail[b.dataset.dview]), "상세 이미지 · " + LANGS.find(([l]) => l === b.dataset.dview)[1]); }
    else if (b.dataset.dadd) { pickTarget = { detail: b.dataset.dadd }; $("filePick").multiple = false; $("filePick").click(); }
    else if (b.dataset.ddel) { delete ed.detail[b.dataset.ddel]; redraw("detail"); }
    else if (b.dataset.cdel !== undefined) {
      const [gone] = ed.colors.splice(Number(b.dataset.cdel), 1);
      delete ed.soldOut[gone.name];
      redraw("colors", "stock");
    } else if (b.id === "addColor") {
      if (ed.colors.length >= 6) { toast("색상은 6개까지입니다.", true); return; }
      ed.colors.push({ name: "새 색상", images: [], desc: "" });
      redraw("colors", "stock");
    } else if (b.dataset.stock) {
      const [ci, size, out] = b.dataset.stock.split(":");
      const name = ed.colors[Number(ci)].name;
      const list = new Set(ed.soldOut[name] || []);
      out === "1" ? list.add(size) : list.delete(size);
      ed.soldOut[name] = [...list];
      redraw("stock");
    } else if (b.dataset.save) saveProduct(b.dataset.save);
    else if (b.id === "delProduct") {
      if (!confirmTwice(b)) return;
      try { await api("/products/" + encodeURIComponent(ed.id), { method: "DELETE" }); toast("삭제했습니다."); location.hash = "products"; }
      catch (err) { toast(err.message, true); }
    }
  });

  async function saveProduct(status) {
    const msg = $("saveMsg"); msg.textContent = "";
    ed.status = status;
    const body = fromEditor();
    const names = ed.colors.map((c) => c.name.trim());
    if (names.some((n) => !n) || new Set(names).size !== names.length) { msg.textContent = "색상 이름이 비었거나 겹칩니다."; return; }
    if (ed.colors.some((c) => !c.images.length)) { msg.textContent = "색상마다 사진을 한 장 이상 올려 주세요."; return; }
    try {
      const r = ed.isNew ? await api("/products", { method: "POST", body }) : await api("/products/" + encodeURIComponent(ed.id), { method: "PUT", body });
      toast(status === "ACTIVE" ? "저장했습니다. 스토어에는 1분 안에 반영됩니다." : "숨김으로 저장했습니다.");
      if (ed.isNew) location.hash = "product/" + r.product.id;
      else { ed = toEditor(r.product); renderProduct(); }
    } catch (e) { msg.textContent = e.message; window.scrollTo(0, 0); }
  }

  // 사진을 흰 바탕 JPEG로 바꿔 올린다. 상품 사진은 긴 변 1400px, 상세 이미지는 폭 1000px 로 줄인다.
  async function shrink(file, forDetail) {
    const bmp = await createImageBitmap(file);
    const scale = forDetail ? Math.min(1, 1000 / bmp.width) : Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    for (const q of [0.9, 0.8, 0.7, 0.6]) {
      const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", q));
      if (blob && blob.size <= 1400000) return blob;
    }
    throw new Error("사진이 너무 큽니다. 더 작은 파일로 올려 주세요.");
  }

  $("filePick").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    const target = pickTarget;
    if (!ed || !target || !files.length) return;
    toast(`사진 ${files.length}장 올리는 중…`);
    try {
      for (const f of files) {
        const blob = await shrink(f, !!target.detail);
        const r = await api("/uploads", { method: "POST", raw: blob });
        if (target.detail) ed.detail[target.detail] = r.path;
        else {
          const imgs = ed.colors[target.color].images;
          if (imgs.length >= 12) throw new Error("색상마다 사진은 12장까지입니다.");
          imgs.push(r.path);
          if (!ed.cardFront) ed.cardFront = r.path; else if (!ed.cardBack) ed.cardBack = r.path;
        }
      }
      toast("올렸습니다. 저장해야 스토어에 반영됩니다.");
    } catch (err) { toast(err.message, true); }
    if ($("previewBox")) redraw("colors", "detail");
  });

  // ---------- 스토어 설정 ----------

  async function viewSettings() {
    const [{ settings }, { products }, { log }] = await Promise.all([api("/settings"), api("/products"), api("/log")]);
    const slots = [0, 1, 2, 3].map((i) => settings.featured[i] || "");
    const ACTION = { login: "로그인", "order.ship": "발송 처리", "order.memo": "주문 메모", "order.cancel": "주문 취소", "order.cancel.failed": "주문 취소 실패",
      "return.status": "반품 상태 변경", "return.refund": "반품 환불", "return.refund.failed": "반품 환불 실패", "product.create": "상품 추가", "product.update": "상품 수정",
      "product.delete": "상품 삭제", "image.upload": "사진 올림", "settings.save": "설정 저장", "member.points": "적립금 조정", "member.memo": "회원 메모", "coupon.create": "쿠폰 만들기", "coupon.issue": "쿠폰 지급",
      "coupon.status": "쿠폰 상태 변경", "benefits.save": "회원 혜택 저장", "campaign.send": "광고 메일 발송" };
    view.innerHTML = `
      <div class="head"><div><span class="label">07 / Settings</span><h1>스토어 설정</h1></div><div class="head-actions"><button class="pill solid" id="saveSettings">저장</button></div></div>
      <div class="split">
        <div>
          <div class="card">
            <h2>스토어 안내 문구</h2>
            <div class="field"><label class="label" for="snotice">스토어 제목 아래 안내</label><input class="in" id="snotice" maxlength="200" value="${esc(settings.notice)}"><p class="hint">비워 두면 안내가 사라집니다. 문구 안의 "무신사 스토어"는 자동으로 무신사 링크가 됩니다.</p></div>
          </div>
          <div class="card">
            <h2>최근 변경 기록</h2>
            <div class="table-wrap"><table><thead><tr><th>시각</th><th>누가</th><th>무엇을</th><th>대상</th></tr></thead>
              <tbody>${log.map((l) => `<tr><td class="mono">${when(l.at)}</td><td>${esc(l.email)}</td><td>${esc(ACTION[l.action] || l.action)}</td><td class="mono">${esc(l.target)}</td></tr>`).join("")}</tbody></table></div>
          </div>
        </div>
        <aside>
          <div class="card"><h2>메인 화면 제품 칸</h2><p class="hint">메인 화면의 제품 4칸에 올릴 상품을 고릅니다. 숨김 상품은 메인에도 나오지 않습니다.</p>
            <div class="stack gap-top">${slots.map((cur, i) => `<select class="in" data-slot="${i}" aria-label="메인 ${i + 1}번 칸"><option value="">비움</option>${products.map((p) => `<option value="${esc(p.id)}" ${p.id === cur ? "selected" : ""}>${esc(p.name)}${p.status === "HIDDEN" ? " (숨김)" : ""}</option>`).join("")}</select>`).join("")}</div></div>
          <div class="card"><h2>배송 · 반품 정책</h2><p class="hint">배송비 무료, 단순 변심 왕복 배송비 ${won(me.returnShippingFee)}. 이 값은 약관과 여러 안내 문구에 함께 적혀 있어 화면에서 바꾸지 않습니다.</p></div>
        </aside>
      </div>`;
    $("saveSettings").addEventListener("click", async () => {
      const featured = [...view.querySelectorAll("[data-slot]")].map((s) => s.value).filter(Boolean);
      try { await api("/settings", { method: "PUT", body: { notice: $("snotice").value, featured } }); toast("저장했습니다. 스토어에는 1분 안에 반영됩니다."); }
      catch (e) { toast(e.message, true); }
    });
  }

  // ---------- 회원 ----------

  const memberState = { q: "", page: 1, filter: "" };
  const loginTags = (m) => [m.kakao && "카카오", m.google && "구글"].filter(Boolean).join(" · ") || "—";
  const day = (s) => { const w = when(s); return w === "—" ? w : w.slice(0, 6); };
  const COUPON_ST = { USABLE: ["ok", "사용 가능"], USED: ["off", "사용함"], EXPIRED: ["off", "기간 만료"] };

  async function viewMembers() {
    const list = await api(`/members?q=${encodeURIComponent(memberState.q)}&page=${memberState.page}&filter=${memberState.filter}`);
    view.innerHTML = `
      <div class="head"><div><span class="label">04 / Members</span><h1>회원관리</h1></div></div>
      <div class="bar">
        <div class="tabs" role="tablist">
          <button class="tab ${memberState.filter ? "" : "on"}" data-filter="" role="tab">전체</button>
          <button class="tab ${memberState.filter ? "on" : ""}" data-filter="marketing" role="tab">광고 수신 동의</button>
        </div>
        <input class="search" id="memberSearch" type="search" placeholder="이름 · 이메일 · 연락처" aria-label="회원 검색" value="${esc(memberState.q)}">
      </div>
      <p class="hint">회원 ${list.total}명 · 그중 광고 수신 동의 ${list.marketing}명. 누적 구매는 결제 완료·발송 완료 주문의 합계입니다.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>이름</th><th>연락처</th><th>로그인</th><th>가입</th><th class="num">주문</th><th class="num">누적 구매</th><th class="num">적립금</th><th>광고 수신</th></tr></thead>
        <tbody>${list.members.map((m) => `
          <tr class="go" data-go="member/${m.id}" tabindex="0">
            <td>${esc(m.name)}<div class="sub">${esc(m.email)}</div></td>
            <td class="mono">${esc(phone(m.phone))}</td>
            <td>${esc(loginTags(m))}</td>
            <td>${day(m.createdAt)}</td>
            <td class="num">${m.orders}</td>
            <td class="num">${won(m.spent)}</td>
            <td class="num">${won(m.points)}</td>
            <td>${m.marketing ? `<span class="st ok">동의</span>` : `<span class="st off">미동의</span>`}</td>
          </tr>`).join("")}</tbody>
      </table></div>
      ${list.members.length ? "" : `<p class="empty">${memberState.q ? "찾는 회원이 없습니다." : "아직 가입한 회원이 없습니다."}</p>`}
      <div class="more">${list.page > 1 ? `<button class="pill sm" data-page="${list.page - 1}">← 이전</button> ` : ""}${list.page * list.pageSize < list.total ? `<button class="pill sm" data-page="${list.page + 1}">다음 →</button>` : ""}</div>`;
    view.querySelectorAll("[data-filter]").forEach((b) => b.addEventListener("click", () => { memberState.filter = b.dataset.filter; memberState.page = 1; viewMembers(); }));
    view.querySelectorAll("[data-page]").forEach((b) => b.addEventListener("click", () => { memberState.page = Number(b.dataset.page); viewMembers(); }));
    let timer;
    $("memberSearch").addEventListener("input", (e) => {
      clearTimeout(timer);
      timer = setTimeout(async () => { memberState.q = e.target.value.trim(); memberState.page = 1; await viewMembers(); const s = $("memberSearch"); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }, 350);
    });
  }

  async function viewMember(id) {
    const [d, { coupons }] = await Promise.all([api(`/members/${encodeURIComponent(id)}`), api("/coupons")]);
    const m = d.member, active = coupons.filter((c) => c.status === "ACTIVE");
    view.innerHTML = `
      <div class="head"><div><a class="label back" href="#members">← 회원 목록</a><h1>${esc(m.name)}</h1></div></div>
      <div class="split">
        <div>
          <div class="card"><h2>주문 ${d.orders.length ? `<span class="sub">최근 ${d.orders.length}건</span>` : ""}</h2>
            ${d.orders.length ? `<div class="table-wrap"><table><thead><tr><th>주문번호</th><th>주문일</th><th class="num">결제</th><th class="num">할인</th><th class="num">적립</th><th>상태</th></tr></thead>
              <tbody>${d.orders.map((o) => `<tr class="go" data-go="order/${esc(o.orderId)}" tabindex="0"><td class="mono">${esc(o.orderId)}</td><td>${day(o.createdAt)}</td><td class="num">${won(o.amount)}</td>
                <td class="num">${o.couponDiscount + o.pointsUsed ? won(o.couponDiscount + o.pointsUsed) : "—"}</td><td class="num">${o.pointsEarned ? won(o.pointsEarned) : "—"}</td><td>${stTag(ORDER_ST, o.status)}</td></tr>`).join("")}</tbody></table></div>`
              : `<p class="hint">주문이 없습니다.</p>`}
          </div>
          <div class="card"><h2>쿠폰</h2>
            ${d.coupons.length ? `<div class="table-wrap"><table><thead><tr><th>쿠폰</th><th>받은 날</th><th>기한</th><th>상태</th></tr></thead>
              <tbody>${d.coupons.map((c) => `<tr><td>${esc(c.name)}<div class="sub">${esc(c.text)}</div></td><td>${day(c.issuedAt)}</td><td>${c.expiresAt ? esc(c.expiresAt.slice(5).replace("-", ". ")) : "없음"}</td><td>${stTag(COUPON_ST, c.state)}</td></tr>`).join("")}</tbody></table></div>`
              : `<p class="hint">받은 쿠폰이 없습니다.</p>`}
            <div class="row2 gap-top">
              <select class="in" id="giveCoupon" aria-label="지급할 쿠폰"><option value="">지급할 쿠폰 고르기</option>${active.map((c) => `<option value="${c.id}">${esc(c.name)} — ${esc(c.text)}</option>`).join("")}</select>
              <button class="pill" id="giveCouponBtn" type="button">이 회원에게 지급</button>
            </div>
          </div>
          <div class="card"><h2>적립금 내역</h2>
            ${d.points.length ? `<div class="table-wrap"><table><thead><tr><th>시각</th><th class="num">변동</th><th>사유</th><th>주문</th></tr></thead>
              <tbody>${d.points.map((p) => `<tr><td class="mono">${when(p.at)}</td><td class="num">${p.delta > 0 ? "+" : "−"}${won(Math.abs(p.delta))}</td><td>${esc(p.reason)}</td><td class="mono">${esc(p.orderId || "—")}</td></tr>`).join("")}</tbody></table></div>`
              : `<p class="hint">적립금 내역이 없습니다.</p>`}
          </div>
        </div>
        <aside>
          <div class="card"><h2>회원 정보</h2>
            <dl class="kv">
              <dt>연락처</dt><dd class="mono">${esc(phone(m.phone))}</dd>
              <dt>이메일</dt><dd>${esc(m.email)}</dd>
              <dt>로그인</dt><dd>${esc(loginTags(m))}</dd>
              <dt>가입</dt><dd>${when(m.createdAt)}</dd>
              <dt>최근 로그인</dt><dd>${when(m.lastLoginAt)}</dd>
              <dt>배송지</dt><dd>${m.zip ? `(${esc(m.zip)}) ${esc(m.addr1)} ${esc(m.addr2)}` : "—"}</dd>
              <dt>광고 수신</dt><dd>${m.marketing ? "동의" : "미동의"} <span class="sub">${day(m.marketingAt)}</span></dd>
              <dt>누적 구매</dt><dd>${won(m.spent)} · ${m.orders}건</dd>
            </dl>
          </div>
          <div class="card"><h2>적립금 ${won(m.points)}</h2>
            <div class="field"><label class="label" for="ptDelta">더하거나 뺄 금액 (빼려면 −)</label><input class="in" id="ptDelta" inputmode="numeric" placeholder="예 : 3000 또는 -1000"></div>
            <div class="field"><label class="label" for="ptReason">사유 (회원에게 보입니다)</label><input class="in" id="ptReason" maxlength="60" placeholder="예 : 리뷰 감사 적립"></div>
            <button class="pill" id="ptBtn" type="button">적립금 반영</button>
          </div>
          <div class="card"><h2>관리자 메모</h2>
            <div class="field"><textarea class="in" id="mMemo" rows="4" maxlength="1000" aria-label="관리자 메모" placeholder="회원에게 보이지 않습니다.">${esc(m.memo)}</textarea></div>
            <button class="pill" id="mMemoBtn" type="button">메모 저장</button>
          </div>
        </aside>
      </div>`;
    const post = async (path, body, okText) => {
      try { await api(`/members/${m.id}/${path}`, { method: "POST", body }); toast(okText); return true; } catch (e) { toast(e.message, true); return false; }
    };
    $("giveCouponBtn").addEventListener("click", async () => {
      if (!$("giveCoupon").value) return toast("지급할 쿠폰을 골라 주세요.", true);
      if (await post("coupon", { couponId: Number($("giveCoupon").value) }, "쿠폰을 지급했습니다.")) viewMember(id);
    });
    $("ptBtn").addEventListener("click", async () => {
      const delta = Number($("ptDelta").value.replace(/[,\s]/g, ""));
      if (!Number.isInteger(delta) || delta === 0) return toast("금액을 숫자로 적어 주세요.", true);
      if (!$("ptReason").value.trim()) return toast("사유를 적어 주세요.", true);
      if (await post("points", { delta, reason: $("ptReason").value }, "적립금을 반영했습니다.")) viewMember(id);
    });
    $("mMemoBtn").addEventListener("click", () => post("memo", { memo: $("mMemo").value }, "메모를 저장했습니다."));
  }

  // ---------- 쿠폰 · 회원 혜택 ----------

  async function viewBenefits() {
    const [{ coupons, members, marketing }, { benefits }] = await Promise.all([api("/coupons"), api("/benefits")]);
    const active = coupons.filter((c) => c.status === "ACTIVE");
    view.innerHTML = `
      <div class="head"><div><span class="label">05 / Coupons &amp; benefits</span><h1>쿠폰 · 혜택</h1></div></div>
      <div class="split">
        <div>
          <div class="card"><h2>쿠폰</h2>
            ${coupons.length ? `<div class="table-wrap"><table><thead><tr><th>쿠폰</th><th>코드</th><th>기한</th><th class="num">발급</th><th class="num">사용</th><th>상태</th><th></th></tr></thead>
              <tbody>${coupons.map((c) => `<tr>
                <td>${esc(c.name)}<div class="sub">${esc(c.text)}</div></td>
                <td class="mono">${esc(c.code || "—")}</td>
                <td>${c.validDays ? `발급 후 ${c.validDays}일` : "없음"}</td>
                <td class="num">${c.issued}</td><td class="num">${c.used}</td>
                <td>${c.status === "ACTIVE" ? `<span class="st ok">발급 중</span>` : `<span class="st off">발급 중지</span>`}</td>
                <td class="acts">${c.status === "ACTIVE"
                  ? `<button class="pill sm" data-issue="${c.id}" data-target="all" type="button">전체 회원에게</button> <button class="pill sm" data-issue="${c.id}" data-target="marketing" type="button">수신 동의 회원에게</button> <button class="pill sm danger" data-status="${c.id}" data-to="OFF" type="button">중지</button>`
                  : `<button class="pill sm" data-status="${c.id}" data-to="ACTIVE" type="button">다시 발급</button>`}</td>
              </tr>`).join("")}</tbody></table></div>
              <p class="hint">전체 회원 ${members}명 · 광고 수신 동의 ${marketing}명. 같은 쿠폰을 안 쓴 채 갖고 있는 회원은 건너뜁니다. 중지해도 이미 받은 쿠폰은 쓸 수 있습니다. 회원 한 명에게만 줄 때는 회원관리에서 지급합니다.</p>`
              : `<p class="hint">아직 만든 쿠폰이 없습니다. 아래에서 만들어 주세요.</p>`}
          </div>
          <div class="card"><h2>새 쿠폰 만들기</h2>
            <div class="field"><label class="label" for="cName">쿠폰 이름 (회원에게 보입니다)</label><input class="in" id="cName" maxlength="40" placeholder="예 : 가입 축하 쿠폰"></div>
            <div class="row2">
              <div class="field"><label class="label" for="cKind">할인 방식</label><select class="in" id="cKind"><option value="AMOUNT">금액 (원)</option><option value="PERCENT">비율 (%)</option></select></div>
              <div class="field"><label class="label" for="cValue" id="cValueLabel">할인 금액 (원)</label><input class="in" id="cValue" inputmode="numeric" placeholder="3000"></div>
            </div>
            <div class="row2">
              <div class="field"><label class="label" for="cMin">최소 주문 금액 (0 = 제한 없음)</label><input class="in" id="cMin" inputmode="numeric" value="0"></div>
              <div class="field"><label class="label" for="cMax">최대 할인 금액 (% 쿠폰만, 0 = 제한 없음)</label><input class="in" id="cMax" inputmode="numeric" value="0" disabled></div>
            </div>
            <div class="row2">
              <div class="field"><label class="label" for="cDays">사용 기한 (발급 후 며칠, 0 = 기한 없음)</label><input class="in" id="cDays" inputmode="numeric" value="30"></div>
              <div class="field"><label class="label" for="cCode">쿠폰 코드 (선택 — 회원이 직접 등록)</label><input class="in" id="cCode" maxlength="30" placeholder="예 : WELCOME2027"></div>
            </div>
            <button class="pill solid" id="cCreate" type="button">쿠폰 만들기</button>
            <p class="hint">만든 쿠폰의 조건은 고칠 수 없습니다. 조건을 바꾸려면 중지하고 새로 만들어 주세요. 쿠폰 코드를 적으면 회원이 마이페이지에서 코드를 넣어 한 번 받을 수 있습니다.</p>
          </div>
        </div>
        <aside>
          <div class="card"><h2>회원 혜택</h2>
            <div class="field"><label class="label" for="bRate">구매 적립률 (%)</label><input class="in" id="bRate" inputmode="decimal" value="${esc(benefits.pointRate)}"><p class="hint">실제 결제 금액 기준. 0이면 적립하지 않습니다.</p></div>
            <div class="field"><label class="label" for="bMinUse">적립금 최소 사용 금액 (원)</label><input class="in" id="bMinUse" inputmode="numeric" value="${esc(benefits.pointMinUse)}"></div>
            <div class="field"><label class="label" for="bSignPts">가입 적립금 (원)</label><input class="in" id="bSignPts" inputmode="numeric" value="${esc(benefits.signupPoints)}"></div>
            <div class="field"><label class="label" for="bSignCoupon">가입 쿠폰</label><select class="in" id="bSignCoupon"><option value="0">주지 않음</option>${active.map((c) => `<option value="${c.id}" ${c.id === benefits.signupCouponId ? "selected" : ""}>${esc(c.name)} — ${esc(c.text)}</option>`).join("")}</select></div>
            <button class="pill solid" id="bSave" type="button">혜택 저장</button>
            <p class="hint">저장한 뒤 가입·결제하는 회원부터 적용됩니다. 전액 취소된 주문은 쓴 쿠폰·적립금을 돌려주고 구매 적립을 거둡니다. 부분 취소·반품 환불은 자동으로 조정하지 않으니 회원관리에서 직접 반영해 주세요.</p>
          </div>
        </aside>
      </div>`;
    const num = (id) => Number($(id).value.replace(/[,\s]/g, ""));
    $("cKind").addEventListener("change", () => {
      const pct = $("cKind").value === "PERCENT";
      $("cValueLabel").textContent = pct ? "할인 비율 (%)" : "할인 금액 (원)";
      $("cValue").placeholder = pct ? "10" : "3000";
      $("cMax").disabled = !pct;
    });
    $("cCreate").addEventListener("click", async () => {
      try {
        await api("/coupons", { method: "POST", body: { name: $("cName").value, kind: $("cKind").value, value: num("cValue"), minOrder: num("cMin"), maxDiscount: num("cMax"), validDays: num("cDays"), code: $("cCode").value } });
        toast("쿠폰을 만들었습니다."); viewBenefits();
      } catch (e) { toast(e.message, true); }
    });
    $("bSave").addEventListener("click", async () => {
      try {
        await api("/benefits", { method: "PUT", body: { pointRate: Number($("bRate").value), pointMinUse: num("bMinUse"), signupPoints: num("bSignPts"), signupCouponId: Number($("bSignCoupon").value) } });
        toast("혜택을 저장했습니다.");
      } catch (e) { toast(e.message, true); }
    });
    view.querySelectorAll("[data-issue]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirmTwice(b)) return;
      try { const r = await api(`/coupons/${b.dataset.issue}/issue`, { method: "POST", body: { target: b.dataset.target } }); toast(`${r.issued}명에게 지급했습니다.`); viewBenefits(); }
      catch (e) { toast(e.message, true); }
    }));
    view.querySelectorAll("[data-status]").forEach((b) => b.addEventListener("click", async () => {
      try { await api(`/coupons/${b.dataset.status}/status`, { method: "POST", body: { status: b.dataset.to } }); viewBenefits(); } catch (e) { toast(e.message, true); }
    }));
  }

  // ---------- 광고 메일 ----------

  async function viewMail() {
    const d = await api("/campaigns");
    view.innerHTML = `
      <div class="head"><div><span class="label">06 / Marketing mail</span><h1>메일 발송</h1></div></div>
      <div class="split">
        <div>
          <div class="card"><h2>새 메일</h2>
            <div class="field"><label class="label" for="mSubject">제목</label><input class="in" id="mSubject" maxlength="100" placeholder="예 : 겨울 신상품이 나왔습니다"><p class="hint">보낼 때 제목 앞에 "(광고)"가 자동으로 붙습니다.</p></div>
            <div class="field"><label class="label" for="mBody">내용</label><textarea class="in" id="mBody" rows="12" maxlength="5000" placeholder="글자만 보냅니다. 링크는 주소를 그대로 적어 주세요."></textarea>
              <p class="hint">본문 아래에 보낸 곳·문의 주소·수신 거부 링크가 자동으로 붙습니다.</p></div>
            <div class="stack">
              <button class="pill" id="mTest" type="button">나에게 시험 발송 (${esc(me.email)})</button>
              <button class="pill solid" id="mSend" type="button" ${d.recipients ? "" : "disabled"}>수신 동의 회원 ${d.recipients}명에게 보내기</button>
            </div>
            <p class="msg" id="mMsg" role="status"></p>
          </div>
        </div>
        <aside>
          <div class="card"><h2>보내기 전에</h2>
            <p class="hint">받는 사람 : 광고 수신에 동의하고 이메일이 있는 회원 ${d.recipients}명 (한 번에 ${d.max}명까지).</p>
            <p class="hint">밤 9시부터 아침 8시까지는 광고 메일을 보낼 수 없습니다.</p>
            <p class="hint">무료 메일 요금제는 하루 100통까지입니다. 주문·발송 안내 메일과 한도를 같이 씁니다.</p>
            ${d.mailReady ? "" : `<p class="msg err">메일 발송 키가 없어 실제로는 나가지 않고 기록만 남습니다.</p>`}
          </div>
          <div class="card"><h2>보낸 기록</h2>
            ${d.campaigns.length ? `<div class="table-wrap"><table><thead><tr><th>시각</th><th>제목</th><th class="num">발송</th></tr></thead>
              <tbody>${d.campaigns.map((c) => `<tr><td class="mono">${when(c.at)}</td><td>${esc(c.subject)}<div class="sub">${esc(c.by)}</div></td><td class="num">${c.sent} / ${c.target}</td></tr>`).join("")}</tbody></table></div>`
              : `<p class="hint">아직 보낸 메일이 없습니다.</p>`}
          </div>
        </aside>
      </div>`;
    const MAIL_ERR = { BAD_CAMPAIGN: "제목과 내용을 적어 주세요.", NIGHT_BLOCKED: "밤 9시부터 아침 8시까지는 광고 메일을 보낼 수 없습니다.", NO_RECIPIENTS: "받는 사람이 없습니다.", TOO_MANY_RECIPIENTS: "받는 사람이 너무 많습니다." };
    const send = async (btn, test) => {
      const msg = $("mMsg"); msg.className = "msg"; msg.textContent = "";
      if (!$("mSubject").value.trim() || !$("mBody").value.trim()) { msg.className = "msg err"; msg.textContent = MAIL_ERR.BAD_CAMPAIGN; return; }
      if (!test && !confirmTwice(btn)) return;
      btn.disabled = true;
      try {
        const r = await api("/campaigns", { method: "POST", body: { subject: $("mSubject").value, body: $("mBody").value, test } });
        msg.className = "msg ok";
        msg.textContent = r.skipped ? "메일 발송 키가 없어 기록만 남겼습니다." : test ? "시험 메일을 보냈습니다. 받은편지함을 확인해 주세요." : `${r.target}명 중 ${r.sent}명에게 보냈습니다.`;
        if (!test) setTimeout(viewMail, 1500);
      } catch (e) { msg.className = "msg err"; msg.textContent = MAIL_ERR[e.data && e.data.error] || e.message; }
      finally { btn.disabled = false; }
    };
    $("mTest").addEventListener("click", () => send($("mTest"), true));
    $("mSend").addEventListener("click", () => send($("mSend"), false));
  }

  start().then(() => { if (!me) showLogin(); });
})();
