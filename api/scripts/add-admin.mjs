// api/scripts/add-admin.mjs — 관리자 계정을 만들거나 비밀번호를 바꾼다. 비밀번호는 이 맥에서 해시로 바뀐 뒤 DB에 들어간다.
// 사용 (api 폴더에서):  node scripts/add-admin.mjs            ← 배포 DB
//                      node scripts/add-admin.mjs --local    ← 로컬 DB (wrangler dev)
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import readline from "node:readline";

const local = process.argv.includes("--local");

// 입력 창구는 하나만 열고, 들어온 줄을 차례로 나눠 준다 (터미널 입력과 파이프 입력 모두 동작)
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
let muted = false;
const write = rl._writeToOutput.bind(rl);
rl._writeToOutput = (s) => { if (!muted) write(s); };   // 비밀번호는 입력한 글자를 화면에 찍지 않는다
const lines = [], waiting = [];
rl.on("line", (l) => (waiting.length ? waiting.shift()(l) : lines.push(l)));
rl.on("close", () => waiting.splice(0).forEach((w) => w("")));

function ask(question, hidden) {
  process.stdout.write(question);
  muted = !!hidden;
  return new Promise((resolve) => {
    const done = (l) => { muted = false; if (hidden) process.stdout.write("\n"); resolve(l); };
    lines.length ? done(lines.shift()) : waiting.push(done);
  });
}

const email = (await ask("관리자 이메일 : ")).trim().toLowerCase();
const name = (await ask("이름 (화면 표시용) : ")).trim();
const pw = await ask("비밀번호 (12자 이상) : ", true);
const pw2 = await ask("비밀번호 다시 : ", true);

rl.close();

if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) { console.error("이메일 형식이 아닙니다."); process.exit(1); }
if (!/^[\p{L}\p{N} ._-]{0,30}$/u.test(name)) { console.error("이름은 글자·숫자·공백만 30자까지 쓸 수 있습니다."); process.exit(1); }
if (pw !== pw2) { console.error("두 비밀번호가 다릅니다."); process.exit(1); }
if (pw.length < 12) { console.error("비밀번호는 12자 이상이어야 합니다."); process.exit(1); }

const ITER = 100000;
const salt = randomBytes(16);
const hash = pbkdf2Sync(pw, salt, ITER, 32, "sha256");
const stored = "pbkdf2-sha256$" + ITER + "$" + salt.toString("base64") + "$" + hash.toString("base64");

// 비밀번호를 바꾸면 그 계정의 기존 로그인은 모두 끊는다. 이메일·이름은 위에서 따옴표가 없는 글자만 통과시켰다.
const sql = "INSERT INTO admins (email, name, pw_hash) VALUES ('" + email + "', '" + name + "', '" + stored + "') "
  + "ON CONFLICT(email) DO UPDATE SET name = excluded.name, pw_hash = excluded.pw_hash; "
  + "DELETE FROM admin_sessions WHERE email = '" + email + "';";
const r = spawnSync("npx", ["wrangler", "d1", "execute", "gof-shop", local ? "--local" : "--remote", "--yes", "--command", sql], { stdio: ["ignore", "ignore", "inherit"] });
console.log(r.status === 0 ? "완료 : " + email + " (" + (local ? "로컬" : "배포") + " DB)" : "실패했습니다. 위 오류를 확인하세요.");
process.exit(r.status || 0);
