// Shop/member.js — 회원 로그인 상태 (카카오 · 구글). config.js 다음에 로드.
// 로그인 토큰은 이 브라우저에만 보관하고(localStorage "gof_member"), API 를 부를 때 Authorization 머리말로 보낸다.
(function () {
  const KEY = "gof_member";
  const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return v && typeof v.token === "string" ? v : null; } catch (_) { return null; } };

  const GOFMember = {
    get token() { const v = read(); return v ? v.token : ""; },
    get name() { const v = read(); return v ? v.name || "" : ""; },
    get loggedIn() { return !!read(); },
    set(token, member) {
      try { localStorage.setItem(KEY, JSON.stringify({ token, name: member && member.name || "" })); } catch (_) {}
      document.dispatchEvent(new CustomEvent("gof:member-changed"));
    },
    clear() {
      try { localStorage.removeItem(KEY); } catch (_) {}
      document.dispatchEvent(new CustomEvent("gof:member-changed"));
    },
    // 로그인 토큰을 실어 API 호출. 로그인이 풀렸으면(401) 보관한 토큰을 지운다.
    async api(path, { method = "GET", body } = {}) {
      const headers = {};
      if (this.token) headers.Authorization = "Bearer " + this.token;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const res = await fetch(GOF_CONFIG.API_BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) this.clear();
      return { ok: res.ok, status: res.status, data };
    },
    // 카카오·구글 로그인 화면으로 보낸다. 끝나면 login.html 로 돌아온다.
    startLogin(provider, extra) {
      location.href = `${GOF_CONFIG.API_BASE}/auth/${provider}/start?origin=${encodeURIComponent(location.origin)}${extra || ""}`;
    },
    async logout() {
      try { await this.api("/auth/logout", { method: "POST", body: {} }); } catch (_) {}
      this.clear();
    },
  };
  // 로그인 뒤 돌아올 주소를 적어 두고(이 탭 안에서만 쓰는 값) 로그인 화면으로. 이 파일과 같은 폴더의 login.html.
  const loginUrl = new URL("login.html", document.currentScript.src).href;
  GOFMember.goLogin = function (back) {
    try { sessionStorage.setItem("gof_after_login", back || location.href); } catch (_) {}
    location.href = loginUrl;
  };
  window.GOFMember = GOFMember;
})();
