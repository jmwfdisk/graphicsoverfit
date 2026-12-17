// api/src/auth.js — 관리자·회원 로그인이 같이 쓰는 암호 도구.

export const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const PBKDF2_ITER = 100000;

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// 저장 형식 : pbkdf2-sha256$반복수$salt(b64)$hash(b64). scripts/add-admin.mjs 가 같은 형식으로 만든다.
export async function verifyPassword(password, stored) {
  const m = /^pbkdf2-sha256\$(\d+)\$([^$]+)\$([^$]+)$/.exec(stored || "");
  // 계정이 없어도 같은 계산을 해서 응답 시간으로 계정 유무를 알 수 없게 한다
  const iter = m ? Math.min(Number(m[1]), PBKDF2_ITER) : PBKDF2_ITER;
  const salt = m ? unb64(m[2]) : new Uint8Array(16);
  const got = await pbkdf2(password, salt, iter);
  return !!m && sameBytes(got, unb64(m[3]));
}

export async function sha256Hex(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 추측할 수 없는 URL-safe 토큰 (256비트)
export function newToken() {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  return b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
