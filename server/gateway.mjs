import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { passwordAllowed } from "./password.mjs";

const PORT = Number(process.env.PORT || 3110);
const APP_PORT = Number(process.env.APP_PORT || 3109);
const DATA_DIR = process.env.DATA_DIR || path.join(process.env.HOME || ".", "Library/Application Support/Toeic2109");
const SESSION_SECONDS = 60 * 60 * 24 * 30;
const MAX_BODY = 700 * 1024;
const COOKIE_SECURE = process.env.COOKIE_SECURE !== "0";
const attempts = new Map();

mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(path.join(DATA_DIR, "toeic.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    nickname TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    daily_goal INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS progress (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS scores (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    study_day INTEGER NOT NULL,
    correct INTEGER NOT NULL,
    total INTEGER NOT NULL,
    elapsed_ms INTEGER NOT NULL,
    completed_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, study_day)
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_scores_day ON scores(study_day);
  PRAGMA optimize;
`);

const now = () => Math.floor(Date.now() / 1000);
const tokenHash = (token) => createHash("sha256").update(token).digest("hex");
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const parseCookies = (header = "") => Object.fromEntries(header.split(";").map((item) => item.trim().split(/=(.*)/s).slice(0, 2)).filter(([key]) => key));

function securityHeaders(extra = {}) {
  return {
    ...extra,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
}

function json(response, status, body) {
  response.writeHead(status, securityHeaders({ "Content-Type": "application/json; charset=utf-8" }));
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("요청이 너무 큽니다.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    const hostname = new URL(origin).hostname;
    return [request.headers.host, request.headers["x-forwarded-host"]]
      .flatMap((host) => String(host || "").split(","))
      .some((host) => new URL(`http://${host.trim()}`).hostname === hostname);
  } catch { return false; }
}

function currentUser(request) {
  const token = parseCookies(request.headers.cookie).toeic_session;
  if (!token) return null;
  return db.prepare(`
    SELECT u.id, u.username, u.nickname, u.daily_goal AS dailyGoal
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).get(tokenHash(token), now()) || null;
}

function makeSession(response, userId) {
  const token = randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(tokenHash(token), userId, now() + SESSION_SECONDS);
  response.setHeader("Set-Cookie", `toeic_session=${token}; Path=/; HttpOnly; ${COOKIE_SECURE ? "Secure; " : ""}SameSite=Lax; Max-Age=${SESSION_SECONDS}`);
}

function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  return { salt, hash: scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex") };
}

function validPassword(password, salt, expected) {
  const actual = Buffer.from(hashPassword(password, salt).hash, "hex");
  const wanted = Buffer.from(expected, "hex");
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

function rateAllowed(request) {
  const key = String(request.headers["x-forwarded-for"] || request.socket.remoteAddress || "unknown").split(",")[0];
  const cutoff = Date.now() - 15 * 60_000;
  const recent = (attempts.get(key) || []).filter((time) => time > cutoff);
  recent.push(Date.now());
  attempts.set(key, recent);
  return recent.length <= 12;
}

function loginPage(error = "") {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TOEIC 영단어 정복</title><style>
  *{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:flex-start;justify-content:center;background:#f3f0e8;color:#17211c;font-family:Arial,"Apple SD Gothic Neo",sans-serif}.shell{width:min(900px,calc(100% - 28px));margin:24px 0;display:grid;grid-template-columns:1fr 1fr;background:#fffdf8;border:1px solid #d8d4c9;border-radius:28px;overflow:hidden;box-shadow:0 24px 70px #17211c12}.intro{padding:58px;background:#174f3d;color:white}.intro h1{font-size:52px;line-height:1.02;letter-spacing:-.06em;margin:0}.forms{padding:44px}.forms h2{margin:0 0 20px;font-size:24px}.forms form{display:grid;gap:10px;margin-bottom:30px}.forms label{font-size:12px;font-weight:800}.forms input{width:100%;height:46px;border:1px solid #d8d4c9;border-radius:11px;padding:0 13px;background:white}.forms button{height:48px;border:0;border-radius:11px;background:#17211c;color:white;font-weight:900;cursor:pointer}.forms .join button{background:#315bf5}.divider{height:1px;background:#e3dfd5;margin:28px 0}.error{padding:11px;border-radius:9px;background:#fae9e5;color:#a52d21;font-size:13px;margin-bottom:18px}@media(max-width:700px){.shell{grid-template-columns:1fr}.intro{padding:34px}.intro h1{font-size:38px}.forms{padding:30px}}
  </style></head><body><main class="shell"><section class="intro"><h1>TOEIC<br>영단어 정복</h1></section><section class="forms">${error ? `<div class="error">${escapeHtml(error)}</div>` : ""}<h2>로그인</h2><form method="post" action="/auth/login"><label for="login-id">아이디</label><input id="login-id" name="username" autocomplete="username" required><label for="login-password">비밀번호</label><input id="login-password" name="password" type="password" pattern="[!-~]+" autocomplete="current-password" required><button>로그인</button></form><div class="divider"></div><h2>회원가입</h2><form class="join" method="post" action="/auth/register"><label for="join-id">아이디</label><input id="join-id" name="username" minlength="4" maxlength="20" pattern="[A-Za-z0-9_]+" autocomplete="username" required><label for="join-password">비밀번호</label><input id="join-password" name="password" type="password" pattern="[!-~]+" autocomplete="new-password" required><label for="join-nickname">닉네임</label><input id="join-nickname" name="nickname" minlength="2" maxlength="12" required><button>계정 만들기</button></form></section></main></body></html>`;
}

function serveLogin(response, error = "", status = 200) {
  response.writeHead(status, securityHeaders({
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  }));
  response.end(loginPage(error));
}

async function authRoute(request, response, url) {
  if (!rateAllowed(request)) return serveLogin(response, "잠시 후 다시 시도하세요.", 429);
  const params = new URLSearchParams(await readBody(request));
  const username = (params.get("username") || "").trim().toLowerCase();
  const password = params.get("password") || "";

  if (url.pathname === "/auth/register") {
    const nickname = (params.get("nickname") || "").trim();
    if (!/^[a-z0-9_]{4,20}$/.test(username)) return serveLogin(response, "아이디는 영문 소문자, 숫자, 밑줄 4~20자로 입력하세요.", 400);
    if (!passwordAllowed(password)) return serveLogin(response, "비밀번호를 확인하세요.", 400);
    if (!/^[가-힣A-Za-z0-9_ ]{2,12}$/.test(nickname)) return serveLogin(response, "닉네임은 2~12자로 입력하세요.", 400);
    const { salt, hash } = hashPassword(password);
    try {
      const result = db.prepare("INSERT INTO users(username,nickname,password_salt,password_hash,created_at) VALUES (?,?,?,?,?)").run(username, nickname, salt, hash, now());
      makeSession(response, Number(result.lastInsertRowid));
      response.writeHead(303, { Location: "/" });
      return response.end();
    } catch (error) {
      return serveLogin(response, String(error).includes("nickname") ? "이미 사용 중인 닉네임입니다." : "이미 사용 중인 아이디입니다.", 409);
    }
  }

  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
  if (!user || !validPassword(password, user.password_salt, user.password_hash)) return serveLogin(response, "아이디 또는 비밀번호가 맞지 않습니다.", 401);
  makeSession(response, user.id);
  response.writeHead(303, { Location: "/" });
  response.end();
}

async function apiRoute(request, response, url, user) {
  if (!user) return json(response, 401, { error: "로그인이 필요합니다." });
  if (request.method !== "GET" && !sameOrigin(request)) return json(response, 403, { error: "허용되지 않은 요청입니다." });

  if (request.method === "GET" && url.pathname === "/api/me") return json(response, 200, { user });
  if (request.method === "GET" && url.pathname === "/api/progress") {
    const row = db.prepare("SELECT data FROM progress WHERE user_id = ?").get(user.id);
    return json(response, 200, { progress: row ? JSON.parse(row.data) : null });
  }
  if (request.method === "PUT" && url.pathname === "/api/progress") {
    const data = JSON.parse(await readBody(request));
    if (!data || typeof data !== "object" || typeof data.records !== "object") return json(response, 400, { error: "잘못된 진도 데이터입니다." });
    db.prepare("INSERT INTO progress(user_id,data,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at").run(user.id, JSON.stringify(data), now());
    return json(response, 200, { ok: true });
  }
  if (request.method === "PUT" && url.pathname === "/api/settings") {
    const body = JSON.parse(await readBody(request));
    const goal = Number(body.dailyGoal);
    if (![10, 25, 50].includes(goal)) return json(response, 400, { error: "지원하지 않는 학습량입니다." });
    db.prepare("UPDATE users SET daily_goal = ? WHERE id = ?").run(goal, user.id);
    return json(response, 200, { dailyGoal: goal });
  }
  if (request.method === "POST" && url.pathname === "/api/scores") {
    const body = JSON.parse(await readBody(request));
    const studyDay = Number(body.studyDay), correct = Number(body.correct), total = Number(body.total), elapsed = Number(body.elapsedMs);
    if (!Number.isInteger(studyDay) || studyDay < 1 || studyDay > 1000 || !Number.isInteger(correct) || !Number.isInteger(total) || total < 1 || total > 100 || correct < 0 || correct > total || !Number.isInteger(elapsed) || elapsed < 1000 || elapsed > 10_800_000) return json(response, 400, { error: "잘못된 점수입니다." });
    const previous = db.prepare("SELECT * FROM scores WHERE user_id=? AND study_day=?").get(user.id, studyDay);
    const better = !previous || correct / total > previous.correct / previous.total || (correct / total === previous.correct / previous.total && elapsed < previous.elapsed_ms);
    if (better) db.prepare("INSERT INTO scores(user_id,study_day,correct,total,elapsed_ms,completed_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,study_day) DO UPDATE SET correct=excluded.correct,total=excluded.total,elapsed_ms=excluded.elapsed_ms,completed_at=excluded.completed_at").run(user.id, studyDay, correct, total, elapsed, now());
    return leaderboard(response, user.id, studyDay);
  }
  if (request.method === "GET" && url.pathname === "/api/leaderboard") {
    const day = Number(url.searchParams.get("day"));
    if (!Number.isInteger(day) || day < 1) return json(response, 400, { error: "잘못된 학습 일차입니다." });
    return leaderboard(response, user.id, day);
  }
  if (request.method === "POST" && url.pathname === "/api/logout") {
    const token = parseCookies(request.headers.cookie).toeic_session;
    if (token) db.prepare("DELETE FROM sessions WHERE token_hash=?").run(tokenHash(token));
    response.setHeader("Set-Cookie", `toeic_session=; Path=/; HttpOnly; ${COOKIE_SECURE ? "Secure; " : ""}SameSite=Lax; Max-Age=0`);
    return json(response, 200, { ok: true });
  }
  return json(response, 404, { error: "찾을 수 없습니다." });
}

function leaderboard(response, userId, studyDay) {
  const rows = db.prepare(`SELECT u.id,u.nickname,s.correct,s.total,s.elapsed_ms AS elapsedMs FROM scores s JOIN users u ON u.id=s.user_id WHERE s.study_day=? ORDER BY (CAST(s.correct AS REAL)/s.total) DESC,s.elapsed_ms ASC,s.completed_at ASC LIMIT 100`).all(studyDay);
  const entries = rows.map((row, index) => ({ rank: index + 1, nickname: row.nickname, correct: row.correct, total: row.total, percent: Math.round(row.correct / row.total * 100), elapsedMs: row.elapsedMs, me: row.id === userId }));
  return json(response, 200, { studyDay, entries, myRank: entries.find((item) => item.me)?.rank || null });
}

function proxy(request, response) {
  const upstream = http.request({ hostname: "127.0.0.1", port: APP_PORT, method: request.method, path: request.url, headers: { ...request.headers, host: request.headers.host, "x-forwarded-proto": "https" } }, (upstreamResponse) => {
    response.writeHead(upstreamResponse.statusCode || 502, securityHeaders(upstreamResponse.headers));
    upstreamResponse.pipe(response);
  });
  upstream.on("error", () => json(response, 502, { error: "앱을 시작하는 중입니다." }));
  request.pipe(upstream);
}

const server = http.createServer(async (request, response) => {
  try {
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now());
    const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
    if (request.method === "GET" && url.pathname === "/login") return currentUser(request) ? (response.writeHead(303, { Location: "/" }), response.end()) : serveLogin(response);
    if (request.method === "POST" && (url.pathname === "/auth/login" || url.pathname === "/auth/register")) return await authRoute(request, response, url);
    const user = currentUser(request);
    if (url.pathname.startsWith("/api/")) return await apiRoute(request, response, url, user);
    if (!user) { response.writeHead(303, { Location: "/login" }); return response.end(); }
    proxy(request, response);
  } catch (error) {
    json(response, 500, { error: "요청을 처리하지 못했습니다." });
    console.error(error);
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`Auth gateway listening on 127.0.0.1:${PORT}`));
