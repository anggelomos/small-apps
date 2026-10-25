import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import middleware from "../middleware.js";
import { MAX_CHARS, createMorningPages, validateEntry } from "../api/_lib/morning-pages.js";
import { MAX_CHARS as SCHEMA_MAX_CHARS } from "../db/morning-pages/schema.js";
import { COOKIE_NAME, signSession } from "../api/_lib/session.js";

const SESSION_SECRET = "test-session-secret";
process.env.SESSION_SECRET = SESSION_SECRET;
const ORIGIN = "https://site.test";

const PAGE = { id: "5B0C6F8E-3D2A-4C1B-9E7F-0A1B2C3D4E5F", text: "Morning. ".repeat(200) + "Señal, café ☕\n", timeZone: "America/Montevideo" };

const DB_ENV = {
  MORNING_PAGES_SUPABASE_URL: "https://db.test/",
  MORNING_PAGES_SUPABASE_APIKEY: "anon-key",
  MORNING_PAGES_SUPABASE_JWT: "writer-jwt",
  MORNING_PAGES_CF_ACCESS_CLIENT_ID: "access-id",
  MORNING_PAGES_CF_ACCESS_CLIENT_SECRET: "access-secret",
};

function setup({ env = DB_ENV, status = 201, code = null, fail = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    if (fail) throw new Error("offline");
    return status === 201 ? new Response(null, { status }) : Response.json({ code, message: "nope" }, { status });
  };
  const POST = createMorningPages({ env: { SESSION_SECRET, ...env }, fetchImpl });
  return { calls, POST };
}

const post = (body, { cookie = signSession(SESSION_SECRET), origin = ORIGIN } = {}) => new Request(`${ORIGIN}/api/morning-pages`, {
  method: "POST",
  headers: { host: "site.test", origin, "content-type": "application/json", ...(cookie ? { cookie: `${COOKIE_NAME}=${cookie}` } : {}) },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

test("validation: uuid id, non-blank text up to the limit (stored exactly), a real IANA zone", () => {
  assert.deepEqual(validateEntry(PAGE).entry, { id: PAGE.id.toLowerCase(), text: PAGE.text, time_zone: "America/Montevideo" });
  assert.equal(MAX_CHARS, SCHEMA_MAX_CHARS);
  const bad = [
    null, "x", { ...PAGE, id: "nope" }, { ...PAGE, id: undefined }, { ...PAGE, text: " \n\t " }, { ...PAGE, text: 42 },
    { ...PAGE, text: "a".repeat(MAX_CHARS + 1) }, { ...PAGE, timeZone: "Mars/Olympus" }, { ...PAGE, timeZone: "" },
    { ...PAGE, timeZone: "America/Montevideo; drop" },
  ];
  for (const body of bad) assert.ok(validateEntry(body).error, JSON.stringify(body)?.slice(0, 60));
  // The limit counts characters like the page does (code points), so 50,000 emoji still fit.
  assert.ok(validateEntry({ ...PAGE, text: "☕".repeat(MAX_CHARS) }).entry);
  assert.ok(validateEntry({ ...PAGE, timeZone: "UTC" }).entry);
});

test("API: logged out is 401 in middleware and the function, without calling the database", async () => {
  const { calls, POST } = setup();
  for (const cookie of [null, "garbage", signSession("other-secret")]) {
    assert.equal(middleware(post(PAGE, { cookie })).status, 401);
    assert.equal((await POST(post(PAGE, { cookie }))).status, 401);
  }
  assert.equal(calls.length, 0);
});

test("API: rejects cross-site posts, bad JSON and invalid pages", async () => {
  const { calls, POST } = setup();
  assert.equal((await POST(post(PAGE, { origin: "https://evil.test" }))).status, 403);
  assert.equal((await POST(post("{nope"))).status, 400);
  assert.equal((await POST(post({ ...PAGE, text: "   " }))).status, 400);
  assert.equal(calls.length, 0);
});

test("API: inserts the row through PostgREST with the Access token, anon apikey and writer JWT", async () => {
  const { calls, POST } = setup();
  const res = await POST(post(PAGE));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await res.json(), { ok: true, id: PAGE.id.toLowerCase() });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://db.test/rest/v1/entries");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.redirect, "manual");
  assert.deepEqual(calls[0].init.headers, {
    apikey: "anon-key",
    authorization: "Bearer writer-jwt",
    "content-type": "application/json",
    "content-profile": "morning_pages",
    prefer: "return=minimal",
    "cf-access-client-id": "access-id",
    "cf-access-client-secret": "access-secret",
  });
  assert.deepEqual(calls[0].body, { id: PAGE.id.toLowerCase(), text: PAGE.text, time_zone: "America/Montevideo" });
});

test("API: without Access env (local Kong) the Cloudflare headers are left out", async () => {
  const { MORNING_PAGES_CF_ACCESS_CLIENT_ID, MORNING_PAGES_CF_ACCESS_CLIENT_SECRET, ...local } = DB_ENV;
  const { calls, POST } = setup({ env: local });
  assert.equal((await POST(post(PAGE))).status, 200);
  assert.ok(!("cf-access-client-id" in calls[0].init.headers));
});

test("API: a retry of a page that already landed (duplicate id) counts as saved", async () => {
  const res = await setup({ status: 409, code: "23505" }).POST(post(PAGE));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, id: PAGE.id.toLowerCase(), duplicate: true });
});

test("API: missing config, database errors and timeouts are retryable (not 400)", async () => {
  const { MORNING_PAGES_SUPABASE_JWT, ...noJwt } = DB_ENV;
  const missing = await setup({ env: noJwt }).POST(post(PAGE));
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error, /MORNING_PAGES_SUPABASE_JWT/);
  for (const [status, code] of [[400, "23514"], [401, "PGRST301"], [403, null], [409, "23503"], [500, null], [302, null]]) {
    assert.equal((await setup({ status, code }).POST(post(PAGE))).status, 502, `${status}`);
  }
  assert.equal((await setup({ fail: true }).POST(post(PAGE))).status, 502);
});

test("page: noindex, posts to the API with a kept id, no prototype leftovers, and is last on the dashboard", () => {
  const html = readFileSync("private/morning-pages/index.html", "utf8");
  assert.match(html, /noindex/);
  assert.match(html, /<title>Morning Pages<\/title>/);
  assert.match(html, /"\/api\/morning-pages"/);
  assert.match(html, /crypto\.randomUUID\(\)/);
  assert.match(html, /spellcheck="true" autocorrect="on" autocomplete="off" autocapitalize="sentences"/);
  assert.match(html, /const MAX_CHARS = 50000;/);
  assert.match(html, /const MIN_CHARS = 800; /); // default target; a long-press overrides it per device
  assert.match(html, /const MIN_RANGE = \[100, 10000\];/);
  assert.doesNotMatch(html, /MORNING_PAGES_|supabase|lomos|-proto|tune|SAMPLE|fakeSend|<h1/i);
  const session = readFileSync("private/session.js", "utf8");
  const apps = [...session.matchAll(/name: "([^"]+)", desc: "([^"]+)", href: "([^"]+)"/g)];
  const last = apps.at(-1);
  assert.deepEqual(last.slice(1), ["Morning Pages", "Write your morning pages, then send them.", "/private/morning-pages/"]);
  assert.ok(last[2].length <= 65);
});
