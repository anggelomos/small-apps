import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import middleware from "../middleware.js";
import { DATA_SOURCE_ID, bodyLines, createCravingLog, dbRow, logLine, montevideo, notionPage, validateEntry } from "../api/_lib/craving-log.js";
import { COOKIE_NAME, signSession } from "../api/_lib/session.js";

const SESSION_SECRET = "test-session-secret";
process.env.SESSION_SECRET = SESSION_SECRET;
const ORIGIN = "https://site.test";
const NOW = Date.parse("2026-10-20T01:30:00Z"); // 22:30 in Montevideo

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

const entryOf = (body) => validateEntry(body, NOW).entry;

const DB_ENV = {
  CRAVING_LOG_SUPABASE_URL: "https://db.test/",
  CRAVING_LOG_SUPABASE_APIKEY: "anon-key",
  CRAVING_LOG_SUPABASE_JWT: "writer-jwt",
  CRAVING_LOG_CF_ACCESS_CLIENT_ID: "access-id",
  CRAVING_LOG_CF_ACCESS_CLIENT_SECRET: "access-secret",
};

function setup({ env = DB_ENV, status = 201, code = null, fail = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    if (fail) throw new Error("offline");
    return status === 201 ? new Response(null, { status }) : Response.json({ code, message: "nope" }, { status });
  };
  const POST = createCravingLog({ env: { SESSION_SECRET, ...env }, now: () => NOW, fetchImpl });
  return { calls, POST };
}

const post = (body, { cookie = signSession(SESSION_SECRET), origin = ORIGIN } = {}) => new Request(`${ORIGIN}/api/craving-log`, {
  method: "POST",
  headers: { host: "site.test", origin, "content-type": "application/json", ...(cookie ? { cookie: `${COOKIE_NAME}=${cookie}` } : {}) },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

test("rows match the validated [TEST] rows in LogsDB", () => {
  const already = entryOf(ALREADY);
  assert.equal(logLine(already), "Junk food - I'm tired after work and want something sweet - already-did-it");
  assert.deepEqual(bodyLines(already), [
    "Craving: Junk food",
    "When: 2026-10-19 21:30",
    "Why: I'm tired after work and want something sweet",
    "Before: Watching a video on the couch",
    "Trigger: Saw a dessert ad",
    "Outcome: already-did-it",
  ]);

  const resisted = entryOf(RESISTED);
  assert.deepEqual(bodyLines(resisted).slice(5), ["Activities: ☑ Drink water, ☑ Go for a walk", "Still wanted it: No", "Outcome: resisted"]);

  const page = notionPage(resisted);
  assert.deepEqual(page.parent, { type: "data_source_id", data_source_id: DATA_SOURCE_ID });
  assert.deepEqual(page.properties.Blank, { title: [] });
  assert.equal(page.properties.Type.select.name, "craving-log");
  assert.equal(page.properties.Date.date.start, "2026-10-19T22:00:00-03:00");
  assert.deepEqual(page.properties.Tags.multi_select, [{ name: "social-media" }, { name: "resisted" }]);
  assert.equal(page.properties.Log.rich_text[0].text.content, "Social media - I feel anxious about tomorrow and want to scroll - resisted");
  assert.equal(page.children.length, 8);
  assert.equal(page.children[0].bulleted_list_item.rich_text[0].text.content, "Craving: Social media");
});

test("Log cuts a long why to ~80 characters on one line; the body keeps it whole", () => {
  const why = "I could not sleep and kept thinking about work stuff,\nso I opened Instagram and scrolled for a long time.";
  const entry = entryOf({ ...ALREADY, craving: "youtube", why });
  assert.equal(logLine(entry), "YouTube - I could not sleep and kept thinking about work stuff, so I opened Instagram and… - already-did-it");
  assert.equal(bodyLines(entry)[2], `Why: ${why}`);
});

test("Montevideo wall time and offset", () => {
  assert.deepEqual(montevideo(Date.parse("2026-10-20T01:00:00Z")), { date: "2026-10-19", time: "22:00", offset: "-03:00" });
});

test("validation: required fields, known values, consistent outcome, no future dates", () => {
  assert.ok(entryOf(ALREADY));
  assert.ok(entryOf(RESISTED));
  assert.equal(entryOf({ ...RESISTED, stillWanted: true, outcome: "did-it-anyway" }).outcome, "did-it-anyway");
  const bad = [
    { ...ALREADY, id: undefined },
    { ...ALREADY, id: "a1" },
    { ...ALREADY, craving: "tv" },
    { ...ALREADY, why: "   too short          " },
    { ...ALREADY, before: "  " },
    { ...ALREADY, trigger: "" },
    { ...ALREADY, why: "x".repeat(2001) },
    { ...ALREADY, when: "yesterday-ish" },
    { ...ALREADY, when: new Date(NOW + 10 * 60000).toISOString() },
    { ...ALREADY, outcome: "resisted" },
    { ...ALREADY, mode: "maybe" },
    { ...RESISTED, activities: [], stillWanted: true, outcome: "did-it-anyway" },
    { ...RESISTED, activities: ["water", "water"] },
    { ...RESISTED, activities: ["nap"] },
    { ...RESISTED, stillWanted: "no" },
    { ...RESISTED, outcome: "did-it-anyway" },
  ];
  for (const body of bad) assert.ok(validateEntry(body, NOW).error, JSON.stringify(body));
  assert.equal(entryOf({ ...ALREADY, when: new Date(NOW + 2 * 60000).toISOString() }).mode, "already"); // small clock drift is fine
  // The "Log craving" shortcut on Try something first: resisted with no (or any) activities.
  assert.deepEqual(entryOf({ ...RESISTED, activities: [] }).activities, []);
  assert.deepEqual(entryOf({ ...RESISTED, activities: ["look-at-wall", "do-nothing"] }).activities, ["look-at-wall", "do-nothing"]);
});

test("dbRow: the writer's columns, empty activities and null stillWanted for already", () => {
  assert.deepEqual(dbRow(entryOf(ALREADY)), {
    id: ALREADY.id, craving: "junk-food", mode: "already", outcome: "already-did-it",
    why: ALREADY.why, before: ALREADY.before, trigger: ALREADY.trigger,
    activities: [], still_wanted: null, happened_at: "2026-10-20T00:30:00.000Z",
  });
  const row = dbRow(entryOf({ ...RESISTED, id: RESISTED.id.toUpperCase() }));
  assert.equal(row.id, RESISTED.id);
  assert.deepEqual([row.activities, row.still_wanted], [["water", "walk"], false]);
});

test("API: logged out is 401 in middleware and the function, without calling the database", async () => {
  const { calls, POST } = setup();
  for (const cookie of [null, "garbage", signSession("other-secret")]) {
    assert.equal(middleware(post(ALREADY, { cookie })).status, 401);
    assert.equal((await POST(post(ALREADY, { cookie }))).status, 401);
  }
  assert.equal(calls.length, 0);
});

test("API: rejects cross-site posts, bad JSON and invalid entries", async () => {
  const { calls, POST } = setup();
  assert.equal((await POST(post(ALREADY, { origin: "https://evil.test" }))).status, 403);
  assert.equal((await POST(post("{nope"))).status, 400);
  assert.equal((await POST(post({ ...ALREADY, craving: "tv" }))).status, 400);
  assert.equal(calls.length, 0);
});

test("API: inserts the row through PostgREST with the Access token, anon apikey and writer JWT", async () => {
  const { calls, POST } = setup();
  const res = await POST(post(RESISTED));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, id: RESISTED.id });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://db.test/rest/v1/entries");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.redirect, "manual");
  assert.deepEqual(calls[0].init.headers, {
    apikey: "anon-key",
    authorization: "Bearer writer-jwt",
    "content-type": "application/json",
    "content-profile": "craving_log",
    prefer: "return=minimal",
    "cf-access-client-id": "access-id",
    "cf-access-client-secret": "access-secret",
  });
  assert.deepEqual(calls[0].body, dbRow(entryOf(RESISTED)));
});

test("API: without Access env (local Kong) the Cloudflare headers are left out", async () => {
  const { CRAVING_LOG_CF_ACCESS_CLIENT_ID, CRAVING_LOG_CF_ACCESS_CLIENT_SECRET, ...local } = DB_ENV;
  const { calls, POST } = setup({ env: local });
  assert.equal((await POST(post(ALREADY))).status, 200);
  assert.ok(!("cf-access-client-id" in calls[0].init.headers));
});

test("API: a retry of an entry that already landed (duplicate id) counts as saved", async () => {
  const res = await setup({ status: 409, code: "23505" }).POST(post(ALREADY));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, id: ALREADY.id, duplicate: true });
});

test("API: missing config, database errors and timeouts are retryable (not 400)", async () => {
  const { CRAVING_LOG_SUPABASE_JWT, ...noJwt } = DB_ENV;
  const missing = await setup({ env: noJwt }).POST(post(ALREADY));
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error, /CRAVING_LOG_SUPABASE_JWT/);
  for (const [status, code] of [[400, "23514"], [401, "PGRST301"], [403, null], [409, "23503"], [500, null], [302, null]]) {
    const res = await setup({ status, code }).POST(post(ALREADY));
    assert.equal(res.status, 502, `${status}`);
  }
  assert.equal((await setup({ fail: true }).POST(post(ALREADY))).status, 502);
});

test("page: noindex, posts to the API, keeps unsent entries, and is on the dashboard", () => {
  const html = readFileSync("private/craving-log/index.html", "utf8");
  assert.match(html, /noindex/);
  assert.match(html, /"\/api\/craving-log"/);
  assert.match(html, /craving-log:pending:v1/);
  assert.doesNotMatch(html, /NOTION_TOKEN|api\.notion\.com|CRAVING_LOG_|supabase|lomos/i);
  assert.match(html, /id: crypto\.randomUUID\(\)/); // the server's idempotency key
  const session = readFileSync("private/session.js", "utf8");
  const card = /name: "Craving Log", desc: "([^"]+)", href: "\/private\/craving-log\/"/.exec(session);
  assert.ok(card);
  assert.ok(card[1].length <= 65);
});
