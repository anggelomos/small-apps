import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../middleware.js";
import { POST as routePOST } from "../api/craving-log-bot.js";
import { BOT_SOURCE, createCravingLogBot, dbRow, validateEntry } from "../api/_lib/craving-log.js";

const ORIGIN = "https://site.test";
const NOW = Date.parse("2026-10-20T01:30:00Z");
const TOKEN = "bot-token-for-tests";

const ALREADY = {
  id: "5b0c6f8e-3d2a-4c1b-9e7f-0a1b2c3d4e5f", craving: "junk-food", mode: "already", outcome: "already-did-it",
  why: "I'm tired after work and want something sweet", before: "Watching a video on the couch", trigger: "Saw a dessert ad",
  when: "2026-10-20T00:30:00.000Z",
};
const RESISTED = {
  id: "9d8e7f6a-5b4c-4d3e-8f2a-1b2c3d4e5f60", craving: "social-media", mode: "want", outcome: "resisted", stillWanted: false, activities: ["water", "walk"],
  why: "I feel anxious about tomorrow and want to scroll", before: "Lying in bed", trigger: "Phone notification",
  when: "2026-10-20T01:00:00.000Z",
};

const ENV = {
  CRAVING_LOG_BOT_TOKEN: TOKEN,
  CRAVING_LOG_SUPABASE_URL: "https://db.test/",
  CRAVING_LOG_SUPABASE_APIKEY: "anon-key",
  CRAVING_LOG_GLC_SUPABASE_JWT: "glc-jwt",
  CRAVING_LOG_SUPABASE_JWT: "writer-jwt",
  CRAVING_LOG_CF_ACCESS_CLIENT_ID: "access-id",
  CRAVING_LOG_CF_ACCESS_CLIENT_SECRET: "access-secret",
};

function setup({ env = ENV, status = 201, code = null, fail = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    if (fail) throw new Error("offline");
    return status === 201 ? new Response(null, { status }) : Response.json({ code, message: "nope" }, { status });
  };
  return { calls, POST: createCravingLogBot({ env, now: () => NOW, fetchImpl }) };
}

// A server-to-server call: no cookie, no Origin.
const post = (body, { auth = `Bearer ${TOKEN}` } = {}) => new Request(`${ORIGIN}/api/craving-log-bot`, {
  method: "POST",
  headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

test("bot: the route is the bot handler and isn't behind the session middleware", () => {
  assert.equal(typeof routePOST, "function");
  // Matchers are exact paths unless they end in a :param; none may cover the bot route.
  const covers = (m) => m === "/api/craving-log-bot" || (/\/:\w+\*?$/.test(m) && "/api/craving-log-bot".startsWith(m.replace(/:\w+\*?$/, "")));
  assert.ok(config.matcher.includes("/api/craving-log"));
  assert.ok(!config.matcher.some(covers));
});

test("bot: a missing or wrong token is 401, without calling the database", async () => {
  const { calls, POST } = setup();
  for (const auth of [null, "Bearer", "Bearer wrong", `Bearer ${TOKEN}x`, `Basic ${TOKEN}`]) {
    const res = await POST(post(ALREADY, { auth }));
    assert.equal(res.status, 401, String(auth));
    assert.equal(res.headers.get("www-authenticate"), "Bearer");
  }
  assert.equal(calls.length, 0);
});

test("bot: without CRAVING_LOG_BOT_TOKEN nobody gets in (503)", async () => {
  const { CRAVING_LOG_BOT_TOKEN, ...noToken } = ENV;
  const { calls, POST } = setup({ env: noToken });
  for (const auth of [null, "Bearer ", `Bearer ${TOKEN}`]) assert.equal((await POST(post(ALREADY, { auth }))).status, 503);
  assert.equal(calls.length, 0);
});

test("bot: bad JSON and invalid entries are 400, with the app's validation", async () => {
  const { calls, POST } = setup();
  assert.equal((await POST(post("{nope"))).status, 400);
  const bad = [
    { ...ALREADY, id: "a1" },
    { ...ALREADY, craving: "tv" },
    { ...ALREADY, why: "too short" },
    { ...ALREADY, before: " " },
    { ...ALREADY, trigger: undefined },
    { ...ALREADY, why: "x".repeat(2001) },
    { ...ALREADY, when: new Date(NOW + 10 * 60000).toISOString() },
    { ...ALREADY, outcome: "resisted" },
    { ...RESISTED, activities: ["nap"] },
    { ...RESISTED, activities: [], stillWanted: true, outcome: "did-it-anyway" },
    { ...RESISTED, stillWanted: "no" },
    { ...RESISTED, outcome: "did-it-anyway" },
  ];
  for (const body of bad) {
    const res = await POST(post(body));
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal((await res.json()).error, validateEntry(body, NOW).error);
  }
  assert.equal(calls.length, 0);
});

test("bot: inserts as craving_log_glc with source glc-mental-health, whatever the body says", async () => {
  const { calls, POST } = setup();
  const res = await POST(post({ ...RESISTED, source: "app", kind: "productive", is_test: true, notion_page_id: "p" }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, id: RESISTED.id });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://db.test/rest/v1/entries");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.redirect, "manual");
  assert.deepEqual(calls[0].init.headers, {
    apikey: "anon-key",
    authorization: "Bearer glc-jwt",
    "content-type": "application/json",
    "content-profile": "craving_log",
    prefer: "return=minimal",
    "cf-access-client-id": "access-id",
    "cf-access-client-secret": "access-secret",
  });
  assert.equal(BOT_SOURCE, "glc-mental-health");
  assert.deepEqual(calls[0].body, { ...dbRow(validateEntry(RESISTED, NOW).entry), source: "glc-mental-health" });
});

test("bot: a retry of an id that already landed counts as saved", async () => {
  const res = await setup({ status: 409, code: "23505" }).POST(post(ALREADY));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, id: ALREADY.id, duplicate: true });
});

test("bot: missing database config is 503; database errors and timeouts are 502", async () => {
  for (const name of ["CRAVING_LOG_GLC_SUPABASE_JWT", "CRAVING_LOG_SUPABASE_URL", "CRAVING_LOG_SUPABASE_APIKEY"]) {
    const { [name]: _, ...env } = ENV;
    const { calls, POST } = setup({ env });
    const res = await POST(post(ALREADY));
    assert.equal(res.status, 503, name);
    assert.match((await res.json()).error, new RegExp(name));
    assert.equal(calls.length, 0);
  }
  for (const [status, code] of [[400, "23514"], [401, "PGRST301"], [403, "42501"], [409, "23503"], [500, null], [302, null]]) {
    assert.equal((await setup({ status, code }).POST(post(ALREADY))).status, 502, `${status}`);
  }
  assert.equal((await setup({ fail: true }).POST(post(ALREADY))).status, 502);
});
