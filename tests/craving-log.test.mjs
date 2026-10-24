import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import middleware from "../middleware.js";
import { DATA_SOURCE_ID, bodyLines, createCravingLog, logLine, montevideo, notionPage, validateEntry } from "../api/_lib/craving-log.js";
import { COOKIE_NAME, signSession } from "../api/_lib/session.js";

const SESSION_SECRET = "test-session-secret";
process.env.SESSION_SECRET = SESSION_SECRET;
const ORIGIN = "https://site.test";
const NOW = Date.parse("2026-10-20T01:30:00Z"); // 22:30 in Montevideo

const ALREADY = {
  id: "a1", craving: "junk-food", mode: "already", outcome: "already-did-it",
  why: "I'm tired after work and want something sweet", before: "Watching a video on the couch", trigger: "Saw a dessert ad",
  when: "2026-10-20T00:30:00.000Z",
};
const RESISTED = {
  id: "r1", craving: "social-media", mode: "want", outcome: "resisted", stillWanted: false, activities: ["water", "walk"],
  why: "I feel anxious about tomorrow and want to scroll", before: "Lying in bed", trigger: "Phone notification",
  when: "2026-10-20T01:00:00.000Z",
};

const entryOf = (body) => validateEntry(body, NOW).entry;

function setup({ token = "notion-token", status = 200, fail = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    if (fail) throw new Error("offline");
    return Response.json(status === 200 ? { url: "https://www.notion.so/page" } : { code: "validation_error" }, { status });
  };
  const POST = createCravingLog({ env: { SESSION_SECRET, NOTION_TOKEN: token }, now: () => NOW, fetchImpl });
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
    { ...ALREADY, craving: "tv" },
    { ...ALREADY, why: "   too short          " },
    { ...ALREADY, before: "  " },
    { ...ALREADY, trigger: "" },
    { ...ALREADY, why: "x".repeat(2001) },
    { ...ALREADY, when: "yesterday-ish" },
    { ...ALREADY, when: new Date(NOW + 10 * 60000).toISOString() },
    { ...ALREADY, outcome: "resisted" },
    { ...ALREADY, mode: "maybe" },
    { ...RESISTED, activities: [] },
    { ...RESISTED, activities: ["water", "water"] },
    { ...RESISTED, activities: ["nap"] },
    { ...RESISTED, stillWanted: "no" },
    { ...RESISTED, outcome: "did-it-anyway" },
  ];
  for (const body of bad) assert.ok(validateEntry(body, NOW).error, JSON.stringify(body));
  assert.equal(entryOf({ ...ALREADY, when: new Date(NOW + 2 * 60000).toISOString() }).mode, "already"); // small clock drift is fine
});

test("API: logged out is 401 in middleware and the function, without calling Notion", async () => {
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

test("API: writes the row to Notion with the token", async () => {
  const { calls, POST } = setup();
  const res = await POST(post(RESISTED));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, url: "https://www.notion.so/page" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.notion.com/v1/pages");
  assert.equal(calls[0].init.headers.authorization, "Bearer notion-token");
  assert.ok(calls[0].init.headers["notion-version"]);
  assert.deepEqual(calls[0].body, notionPage(entryOf(RESISTED)));
});

test("API: missing token, Notion errors and timeouts are retryable (not 400)", async () => {
  assert.equal((await setup({ token: "" }).POST(post(ALREADY))).status, 503);
  const rejected = await setup({ status: 400 }).POST(post(ALREADY));
  assert.equal(rejected.status, 502);
  assert.equal((await rejected.json()).code, "validation_error");
  assert.equal((await setup({ fail: true }).POST(post(ALREADY))).status, 502);
});

test("page: noindex, posts to the API, keeps unsent entries, and is on the dashboard", () => {
  const html = readFileSync("private/craving-log/index.html", "utf8");
  assert.match(html, /noindex/);
  assert.match(html, /"\/api\/craving-log"/);
  assert.match(html, /craving-log:pending:v1/);
  assert.doesNotMatch(html, /NOTION_TOKEN|api\.notion\.com/);
  const session = readFileSync("private/session.js", "utf8");
  const card = /name: "Craving Log", desc: "([^"]+)", href: "\/private\/craving-log\/"/.exec(session);
  assert.ok(card);
  assert.ok(card[1].length <= 65);
});
