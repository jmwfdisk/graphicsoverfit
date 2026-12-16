// api/src/util.js — 여러 모듈이 같이 쓰는 작은 도구.

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });
}

export async function readJson(request) {
  try { return await request.json(); } catch (e) { return null; }
}

export function nowIso() { return new Date().toISOString(); }

export function digits(s) { return String(s || "").replace(/\D/g, ""); }

export function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "local";
}

// 한국 시간 기준 오늘 날짜 'YYYY-MM-DD'
export function kstDate(ms = Date.now()) {
  return new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export function yymmdd() {
  return kstDate().slice(2).replace(/-/g, "");
}

export function randomCode(len) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => chars[b % chars.length]).join("");
}

const RATE_WINDOW_MIN = 10;

// 고정 창 요청 제한 (IP + 용도별). 한 문장으로 증가·초기화하므로 동시 요청에도 셈이 맞는다.
// failOpen 이 true 면 제한 테이블에 문제가 생겨도 통과시킨다(주문·결제용). 로그인처럼 막아야 하는 곳은 false.
export async function rateLimited(env, scope, ip, max, failOpen = true) {
  try {
    const now = Date.now();
    const cutoff = new Date(now - RATE_WINDOW_MIN * 60000).toISOString();
    const row = await env.DB.prepare(
      `INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN window_start < ? THEN 1 ELSE count + 1 END,
         window_start = CASE WHEN window_start < ? THEN excluded.window_start ELSE window_start END
       RETURNING count`
    ).bind(`${scope}:${ip}`, new Date(now).toISOString(), cutoff, cutoff).first();
    return !!row && row.count > max;
  } catch (e) {
    console.log("[rate] error", e && e.message || e);
    return !failOpen;
  }
}
