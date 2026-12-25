// api/src/util.js — 여러 모듈이 같이 쓰는 작은 도구.

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });
}

export async function readJson(request) {
  try { return await request.json(); } catch (e) { return null; }
}

export function nowIso() { return new Date().toISOString(); }

export function digits(s) { return String(s || "").replace(/\D/g, ""); }

// IPv6 는 한 회선이 /64 대역을 통째로 쓰므로 앞 네 마디만 남긴다 (주소를 바꿔 가며 요청 제한을 피하지 못하게)
export function clientIp(request) {
  const ip = (request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "local").split(",")[0].trim();
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":") + "::/64";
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

// ---------- 틀린 횟수 제한 (키별 : IP · 주문번호 · 관리자 이메일) ----------
// 확인하기 전에 attempt 로 한 번 세고, 맞으면 clearAttempts, 틀리면 failedAttempt 를 부른다.
// 세는 것과 막는 것을 한 문장으로 하므로 동시에 여러 번 보내도 max 번까지만 확인하게 된다.

export async function attempt(env, key, max, blockMin) {
  const now = nowIso();
  const until = new Date(Date.now() + blockMin * 60000).toISOString();
  const row = await env.DB.prepare(
    `INSERT INTO lookup_attempts (ip, fails, blocked_until, updated_at) VALUES (?1, 1, NULL, ?2)
     ON CONFLICT(ip) DO UPDATE SET
       fails = CASE WHEN blocked_until IS NOT NULL AND blocked_until <= ?2 THEN 1 ELSE fails + 1 END,
       blocked_until = CASE
         WHEN blocked_until IS NOT NULL AND blocked_until > ?2 THEN blocked_until
         WHEN blocked_until IS NOT NULL THEN NULL
         WHEN fails + 1 > ?3 THEN ?4 ELSE NULL END,
       updated_at = ?2
     RETURNING fails, blocked_until`
  ).bind(key, now, max, until).first();
  return { blocked: !!row.blocked_until, until: row.blocked_until || null, fails: row.fails };
}

// 방금 센 시도가 틀렸다. max 번째였으면 지금부터 막고 그 시각을 돌려준다.
export async function failedAttempt(env, key, a, max, blockMin) {
  if (a.fails < max) return null;
  const until = new Date(Date.now() + blockMin * 60000).toISOString();
  await env.DB.prepare(`UPDATE lookup_attempts SET blocked_until = ?, updated_at = ? WHERE ip = ? AND blocked_until IS NULL`).bind(until, nowIso(), key).run();
  return until;
}

export async function clearAttempts(env, key) {
  await env.DB.prepare(`DELETE FROM lookup_attempts WHERE ip = ?`).bind(key).run();
}
