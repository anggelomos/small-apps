import test from "node:test";
import assert from "node:assert/strict";
import middleware from "../middleware.js";
import { POST as login } from "../api/login.js";
import { POST as logout } from "../api/logout.js";
import { GET as me } from "../api/me.js";
import { base32Encode, hotp } from "../api/_lib/totp.js";
import { COOKIE_NAME, signSession } from "../api/_lib/session.js";

const SESSION_SECRET = "test-session-secret";
const KEY = Buffer.from("0123456789abcdefghij");
process.env.SESSION_SECRET = SESSION_SECRET;
process.env.TOTP_SECRET = base32Encode(KEY);

const ORIGIN = "https://site.test";
const withCookie = (token) => (token ? { cookie: `${COOKIE_NAME}=${token}` } : {});
const get = (path, token) => new Request(ORIGIN + path, { headers: { host: "site.test", ...withCookie(token) } });
const post = (path, body, { origin = ORIGIN, token } = {}) => new Request(ORIGIN + path, {
  method: "POST",
  headers: { host: "site.test", origin, "content-type": "application/json", ...withCookie(token) },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const currentCode = () => hotp(KEY, Math.floor(Date.now() / 30000));
const wrongCode = () => String((Number(currentCode()) + 500000) % 1000000).padStart(6, "0");

test("middleware: logged out gets 404 on pages and 401 on /api/me, with no private mentions", async () => {
  for (const token of [null, "garbage", signSession("other-secret")]) {
    const page = middleware(get("/private/app/", token));
    assert.equal(page.status, 404);
    assert.equal(page.headers.get("x-middleware-next"), null);
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(await page.text(), /private|app/i);
    assert.equal(middleware(get("/api/me", token)).status, 401);
  }
});

test("middleware: a valid session passes through, not cached, and renews old cookies", () => {
  const fresh = middleware(get("/private/app/", signSession(SESSION_SECRET)));
  assert.equal(fresh.headers.get("x-middleware-next"), "1");
  assert.equal(fresh.headers.get("cache-control"), "private, no-store");
  assert.equal(fresh.headers.get("set-cookie"), null);

  const old = middleware(get("/api/me", signSession(SESSION_SECRET, Date.now() - 2 * 86_400_000)));
  assert.equal(old.headers.get("x-middleware-next"), "1");
  assert.match(old.headers.get("set-cookie"), new RegExp(`^${COOKIE_NAME}=v1\\.`));
});

test("middleware: denies when SESSION_SECRET is missing", () => {
  const token = signSession(SESSION_SECRET);
  delete process.env.SESSION_SECRET;
  try {
    assert.equal(middleware(get("/private/app/", token)).status, 404);
  } finally {
    process.env.SESSION_SECRET = SESSION_SECRET;
  }
});

test("middleware matcher covers /private, /api/me and private app APIs only", async () => {
  const { config } = await import("../middleware.js");
  assert.deepEqual(config.matcher, ["/private", "/private/:path*", "/api/me", "/api/morning-visualization/:path*", "/api/craving-log", "/api/morning-pages"]);
});

test("/api/me checks the session on its own too", async () => {
  assert.equal(me(get("/api/me")).status, 401);
  const ok = me(get("/api/me", signSession(SESSION_SECRET)));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { module: "/private/session.js" });
});

test("login: correct code sets a valid session cookie", async () => {
  const res = await login(post("/api/login", { code: currentCode() }));
  assert.equal(res.status, 204);
  const cookie = res.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
  const token = cookie.split(";")[0].split("=").slice(1).join("=");
  assert.equal(middleware(get("/private/app/", token)).headers.get("x-middleware-next"), "1");
});

test("login: wrong, malformed, cross-site, or unconfigured requests get no cookie", async () => {
  const cases = [
    [post("/api/login", { code: wrongCode() }), 401],
    [post("/api/login", { code: "12345" }), 401],
    [post("/api/login", "{not json"), 400],
    [post("/api/login", { code: currentCode() }, { origin: "https://evil.test" }), 403],
  ];
  for (const [request, status] of cases) {
    const res = await login(request);
    assert.equal(res.status, status);
    assert.equal(res.headers.get("set-cookie"), null);
  }
  delete process.env.TOTP_SECRET;
  try {
    assert.equal((await login(post("/api/login", { code: currentCode() }))).status, 500);
  } finally {
    process.env.TOTP_SECRET = base32Encode(KEY);
  }
});

test("logout clears the cookie, same origin only", () => {
  const res = logout(post("/api/logout", {}, { token: signSession(SESSION_SECRET) }));
  assert.equal(res.status, 204);
  assert.match(res.headers.get("set-cookie"), new RegExp(`^${COOKIE_NAME}=; Max-Age=0`));
  assert.equal(logout(post("/api/logout", {}, { origin: "https://evil.test" })).status, 403);
});
