import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { dbRow, notionPage, validateEntry } from "../api/_lib/craving-log.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MIGRATIONS_DIR, runMigrations } from "../db/craving-log/migrate.js";
import { entryFromNotionPage } from "../db/craving-log/notion.js";

const ALREADY = {
  id: "5b0c6f8e-3d2a-4c1b-9e7f-0a1b2c3d4e5f", craving: "junk-food", mode: "already", outcome: "already-did-it",
  why: "I'm tired after work and want something sweet", before: "Watching a video on the couch", trigger: "Saw a dessert ad",
  when: "2026-10-20T00:30:00.000Z",
};
const RESISTED = {
  id: "9d8e7f6a-5b4c-4d3e-8f2a-1b2c3d4e5f60", craving: "social-media", mode: "want", outcome: "resisted", stillWanted: false,
  activities: ["water", "walk"], why: "I feel anxious about tomorrow and want to scroll", before: "Lying in bed", trigger: "Phone notification",
  when: "2026-10-20T01:00:00.000Z",
};
const entryOf = (body) => validateEntry(body, Infinity).entry;

// The same SQL shape PostgREST runs for the function's JSON body, as craving_log_writer (or another API role).
async function insertAsWriter(pg, row, role = "craving_log_writer") {
  const cols = Object.keys(row).map((c) => `"${c}"`).join(", ");
  await pg.query(`SET ROLE ${role}`);
  try {
    await pg.query(
      `INSERT INTO craving_log.entries (${cols}) SELECT ${cols} FROM json_populate_recordset(null::craving_log.entries, $1::json)`,
      [JSON.stringify([row])],
    );
  } finally {
    await pg.query("RESET ROLE");
  }
}

const MIGRATION_COUNT = 8;

// What the homelab helpers create: the owner role's schema and the NOLOGIN API roles.
async function emptyDb() {
  const pg = new PGlite();
  await pg.exec("CREATE SCHEMA craving_log; CREATE ROLE craving_log_writer NOLOGIN; CREATE ROLE craving_log_rainwall NOLOGIN; CREATE ROLE craving_log_glc NOLOGIN;");
  return pg;
}

async function freshDb() {
  const pg = await emptyDb();
  const db = drizzle({ client: pg });
  assert.equal(await runMigrations(db), MIGRATION_COUNT);
  assert.equal(await runMigrations(db), 0);
  return pg;
}

// A copy of the migrations folder that stops after the first `count` migrations.
function migrationsUpTo(count) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "craving-log-migrations-"));
  fs.cpSync(MIGRATIONS_DIR, dir, { recursive: true });
  const journalPath = path.join(dir, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
  fs.writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, count) }));
  return dir;
}

const sqlState = async (promise) => {
  try { await promise; } catch (e) { return e.code; }
  return null;
};

test("db: the writer can insert phone rows once, and can't read, change or forge imports", async () => {
  const pg = await freshDb();
  await insertAsWriter(pg, dbRow(entryOf(ALREADY)));
  await insertAsWriter(pg, dbRow(entryOf(RESISTED)));
  assert.equal(await sqlState(insertAsWriter(pg, dbRow(entryOf(ALREADY)))), "23505"); // the function's "already saved"

  const { rows } = await pg.query("SELECT id, source, is_test, activities::text[] AS activities, still_wanted, happened_at FROM craving_log.entries ORDER BY happened_at");
  assert.deepEqual(rows.map((r) => [r.id, r.source, r.is_test, r.activities, r.still_wanted, r.happened_at.toISOString()]), [
    [ALREADY.id, "app", false, [], null, ALREADY.when],
    [RESISTED.id, "app", false, ["water", "walk"], false, RESISTED.when],
  ]);

  await pg.query("SET ROLE craving_log_writer");
  for (const q of ["SELECT 1 FROM craving_log.entries", "UPDATE craving_log.entries SET why = 'x'", "DELETE FROM craving_log.entries"]) {
    assert.equal(await sqlState(pg.query(q)), "42501", q);
  }
  await pg.query("RESET ROLE");
  const forged = { ...dbRow(entryOf({ ...ALREADY, id: "11111111-2222-4333-8444-555555555555" })), source: "notion" };
  assert.equal(await sqlState(insertAsWriter(pg, forged)), "42501");
});

test("db: check constraints keep mode, outcome, activities and stillWanted consistent", async () => {
  const pg = await freshDb();
  const id = () => crypto.randomUUID();
  const bad = [
    { ...dbRow(entryOf(ALREADY)), id: id(), outcome: "resisted" },
    { ...dbRow(entryOf(ALREADY)), id: id(), activities: ["water"] },
    { ...dbRow(entryOf(RESISTED)), id: id(), activities: [], still_wanted: true, outcome: "did-it-anyway" },
    { ...dbRow(entryOf(RESISTED)), id: id(), still_wanted: null },
    { ...dbRow(entryOf(RESISTED)), id: id(), still_wanted: true },
  ];
  for (const row of bad) assert.equal(await sqlState(insertAsWriter(pg, row)), "23514", JSON.stringify(row));
  // Resisted via the "Log craving" shortcut may have no activities; look-at-wall is a known activity.
  await insertAsWriter(pg, { ...dbRow(entryOf(RESISTED)), id: id(), activities: [] });
  await insertAsWriter(pg, { ...dbRow(entryOf(RESISTED)), id: id(), activities: ["look-at-wall"] });
  assert.equal(await sqlState(insertAsWriter(pg, { ...dbRow(entryOf(RESISTED)), id: id(), activities: [], before: null })), "23514");
});

// A LogsDB page as the Notion API returns it for what notionPage() created.
function pageFromNotion(id, entry, log = null) {
  const page = notionPage(entry);
  const rt = (r) => r.map((t) => ({ plain_text: t.text.content }));
  return {
    id,
    properties: {
      Log: { rich_text: log ? [{ plain_text: log }] : rt(page.properties.Log.rich_text) },
      Tags: page.properties.Tags,
      Date: { date: { start: new Date(entry.when).toISOString().replace("Z", "+00:00") } },
    },
    children: page.children.map((b) => ({ type: b.type, [b.type]: { rich_text: rt(b[b.type].rich_text) } })),
  };
}

test("import: a LogsDB page parses back into the entry it was made from", () => {
  for (const body of [ALREADY, RESISTED, { ...RESISTED, activities: [] }, { ...RESISTED, stillWanted: true, outcome: "did-it-anyway", activities: ["brush-teeth", "look-at-wall", "do-nothing", "cold-water", "exercise"] }]) {
    const entry = entryOf(body);
    const pageId = "3fe41ab9-8366-814a-aa52-c56e58c83660";
    const parsed = entryFromNotionPage(pageFromNotion(pageId, entry));
    assert.deepEqual(parsed, { entry: { ...entry, id: pageId }, isTest: false });
  }
  const withNewlines = entryOf({ ...ALREADY, why: "Line one of the reason: tired\nline two, still tired" });
  assert.equal(entryFromNotionPage(pageFromNotion(ALREADY.id, withNewlines)).entry.why, withNewlines.why);
  assert.equal(entryFromNotionPage(pageFromNotion(ALREADY.id, entryOf(ALREADY), "[TEST] Junk food - x - already-did-it")).isTest, true);
});

test("import: a page that doesn't parse stops the import instead of being skipped", () => {
  const page = pageFromNotion(ALREADY.id, entryOf({ ...RESISTED, stillWanted: true, outcome: "did-it-anyway" }));
  page.children = page.children.filter((b) => !b.bulleted_list_item.rich_text[0].plain_text.startsWith("Activities"));
  assert.throws(() => entryFromNotionPage(page), /activities/);
});

// ---------- RainWall rows (migrations 0002-0004) ----------

const HOUR = 60 * 60 * 1000;
const RAINWALL_CRAVING = {
  id: "0f6c2a1e-7b3d-4e5f-8a9b-1c2d3e4f5a6b", source: "rainwall", kind: "craving", craving: "youtube", mode: "want",
  outcome: "did-it-anyway", why: "I want a break from this bug and some noise", before: "Debugging", trigger: "A failing test",
  activities: ["water"], still_wanted: true, happened_at: "2026-10-25T12:00:00.000Z",
};
const RAINWALL_QUICK = {
  id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", source: "rainwall", kind: "craving", craving: "x", mode: "want", outcome: "resisted",
  why: "Just reflex scrolling, closing it right away", activities: [], still_wanted: false, happened_at: "2026-10-25T12:05:00.000Z",
};
const RAINWALL_PRODUCTIVE = {
  id: "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e", source: "rainwall", kind: "productive", craving: "news-ycombinator",
  why: "Read the thread about Postgres enums for work", activities: [], happened_at: "2026-10-25T13:00:00.000Z",
  duration_minutes: 45, progress: ["Read half of it", "Done, took notes"], ended_at: new Date(Date.parse("2026-10-25T13:00:00.000Z") + HOUR).toISOString(),
  end_reason: "closed-tabs",
};
const asRainwall = (pg, row) => insertAsWriter(pg, row, "craving_log_rainwall");

test("db: migrating an existing table keeps every Craving Log row as it was", async () => {
  const pg = await emptyDb();
  const db = drizzle({ client: pg });
  assert.equal(await runMigrations(db, migrationsUpTo(2)), 2);
  await insertAsWriter(pg, dbRow(entryOf(ALREADY)));
  await insertAsWriter(pg, dbRow(entryOf(RESISTED)));
  await pg.query(`INSERT INTO craving_log.entries (source, notion_page_id, is_test, craving, mode, outcome, why, before, trigger, activities, still_wanted, happened_at)
    VALUES ('notion', 'page-1', true, 'porn', 'want', 'did-it-anyway', 'An imported Notion row with enough text', 'b', 't', '{walk}', true, now())`);
  const snapshot = "SELECT id, source::text, is_test, craving::text, mode::text, outcome::text, why, before, trigger, activities::text, still_wanted, happened_at, created_at FROM craving_log.entries ORDER BY id";
  const before = (await pg.query(snapshot)).rows;

  assert.equal(await runMigrations(db), MIGRATION_COUNT - 2);
  assert.deepEqual((await pg.query(snapshot)).rows, before);
  const { rows } = await pg.query("SELECT DISTINCT kind::text, duration_minutes, progress, ended_at, end_reason FROM craving_log.entries");
  assert.deepEqual(rows, [{ kind: "craving", duration_minutes: null, progress: null, ended_at: null, end_reason: null }]);
});

test("db: the Craving Log writer still only adds app cravings with today's five values", async () => {
  const pg = await freshDb();
  await insertAsWriter(pg, dbRow(entryOf(ALREADY)));
  assert.equal(await sqlState(insertAsWriter(pg, dbRow(entryOf(ALREADY)))), "23505");
  const id = () => crypto.randomUUID();
  assert.equal(await sqlState(insertAsWriter(pg, { ...dbRow(entryOf(RESISTED)), id: id(), craving: "x" })), "23514");
  for (const extra of [{ source: "rainwall" }, { kind: "productive" }, { duration_minutes: 5 }]) {
    assert.equal(await sqlState(insertAsWriter(pg, { ...dbRow(entryOf(RESISTED)), id: id(), ...extra })), "42501", JSON.stringify(extra));
  }
});

test("db: the RainWall role adds craving, quick-log and productive rows, insert-only", async () => {
  const pg = await freshDb();
  for (const row of [RAINWALL_CRAVING, RAINWALL_QUICK, RAINWALL_PRODUCTIVE]) await asRainwall(pg, row);
  assert.equal(await sqlState(asRainwall(pg, RAINWALL_CRAVING)), "23505"); // a retry is a duplicate

  const { rows } = await pg.query("SELECT id, kind::text, craving, before, progress, duration_minutes FROM craving_log.entries ORDER BY happened_at");
  assert.deepEqual(rows.map((r) => [r.kind, r.craving, r.before, r.progress, r.duration_minutes]), [
    ["craving", "youtube", "Debugging", null, null],
    ["craving", "x", null, null, null],
    ["productive", "news-ycombinator", null, ["Read half of it", "Done, took notes"], 45],
  ]);

  await pg.query("SET ROLE craving_log_rainwall");
  for (const q of ["SELECT 1 FROM craving_log.entries", "UPDATE craving_log.entries SET why = 'x'", "DELETE FROM craving_log.entries"]) {
    assert.equal(await sqlState(pg.query(q)), "42501", q);
  }
  await pg.query("RESET ROLE");
  const id = () => crypto.randomUUID();
  // RLS keeps it to its own source; notion_page_id and is_test aren't granted at all.
  for (const extra of [{ source: "app", craving: "youtube" }, { is_test: true }, { source: "notion", notion_page_id: "p" }]) {
    assert.equal(await sqlState(asRainwall(pg, { ...RAINWALL_CRAVING, id: id(), ...extra })), "42501", JSON.stringify(extra));
  }
});

test("db: checks reject RainWall rows that aren't a slug or don't fit their kind", async () => {
  const pg = await freshDb();
  const id = () => crypto.randomUUID();
  const bad = [
    ...["YouTube", "youtube.com", "-x", "x-", "a--b", "", "a".repeat(64)].map((craving) => ({ ...RAINWALL_CRAVING, craving })),
    { ...RAINWALL_QUICK, still_wanted: null },
    { ...RAINWALL_QUICK, still_wanted: true },
    { ...RAINWALL_QUICK, outcome: "did-it-anyway" },
    { ...RAINWALL_QUICK, before: "Something" },
    { ...RAINWALL_CRAVING, before: null },
    { ...RAINWALL_CRAVING, duration_minutes: 30 },
    { ...RAINWALL_CRAVING, progress: [] },
    { ...RAINWALL_PRODUCTIVE, duration_minutes: 0 },
    { ...RAINWALL_PRODUCTIVE, duration_minutes: null },
    { ...RAINWALL_PRODUCTIVE, progress: null },
    { ...RAINWALL_PRODUCTIVE, progress: ["ok", null] },
    { ...RAINWALL_PRODUCTIVE, ended_at: null },
    { ...RAINWALL_PRODUCTIVE, ended_at: "2026-10-25T12:00:00.000Z" },
    { ...RAINWALL_PRODUCTIVE, end_reason: null },
    { ...RAINWALL_PRODUCTIVE, mode: "want" },
    { ...RAINWALL_PRODUCTIVE, activities: ["walk"] },
  ];
  for (const row of bad) assert.equal(await sqlState(asRainwall(pg, { ...row, id: id() })), "23514", JSON.stringify(row));
  // A productive session with no "How did it go?" answer is still a valid row.
  await asRainwall(pg, { ...RAINWALL_PRODUCTIVE, id: id(), progress: [], end_reason: "ended-early" });
});

// ---------- GLC - Mental Health bot rows (migrations 0006-0007) ----------

const asGlc = (pg, row) => insertAsWriter(pg, row, "craving_log_glc");
const glcRow = (body) => ({ ...dbRow(entryOf(body)), source: "glc-mental-health" });

test("db: the GLC role adds full-form craving rows for its own source, insert-only", async () => {
  const pg = await freshDb();
  await asGlc(pg, glcRow(ALREADY));
  await asGlc(pg, glcRow(RESISTED));
  await asGlc(pg, glcRow({ ...RESISTED, id: crypto.randomUUID(), activities: [] })); // the app's resisted shortcut
  assert.equal(await sqlState(asGlc(pg, glcRow(ALREADY))), "23505"); // a retry is a duplicate
  const { rows } = await pg.query("SELECT DISTINCT source::text, kind::text, is_test FROM craving_log.entries");
  assert.deepEqual(rows, [{ source: "glc-mental-health", kind: "craving", is_test: false }]);

  await pg.query("SET ROLE craving_log_glc");
  for (const q of ["SELECT 1 FROM craving_log.entries", "UPDATE craving_log.entries SET why = 'x'", "DELETE FROM craving_log.entries"]) {
    assert.equal(await sqlState(pg.query(q)), "42501", q);
  }
  await pg.query("RESET ROLE");
  const id = () => crypto.randomUUID();
  // RLS keeps it to its own source (the column default is app); kind, is_test and notion_page_id aren't granted.
  const { source, ...noSource } = glcRow(ALREADY);
  for (const row of [
    { ...noSource, id: id() },
    ...["app", "rainwall", "notion"].map((src) => ({ ...glcRow(ALREADY), id: id(), source: src })),
    { ...glcRow(ALREADY), id: id(), kind: "craving" },
    { ...glcRow(ALREADY), id: id(), is_test: true },
    { ...glcRow(ALREADY), id: id(), notion_page_id: "p" },
    { ...glcRow(ALREADY), id: id(), duration_minutes: 5 },
  ]) assert.equal(await sqlState(asGlc(pg, row)), "42501", JSON.stringify(row));
  // The other API roles can't write GLC rows either.
  assert.equal(await sqlState(insertAsWriter(pg, { ...glcRow(ALREADY), id: id() })), "42501");
  assert.equal(await sqlState(asRainwall(pg, { ...glcRow(ALREADY), id: id() })), "42501");
});

test("db: GLC rows get no quick-log exception and only the five cravings", async () => {
  const pg = await freshDb();
  const id = () => crypto.randomUUID();
  const quick = { ...glcRow(RESISTED), activities: [], before: null, trigger: null };
  const bad = [
    { ...quick, id: id() },
    { ...glcRow(RESISTED), id: id(), before: null },
    { ...glcRow(RESISTED), id: id(), trigger: null },
    { ...glcRow(RESISTED), id: id(), craving: "x" },
    { ...glcRow(ALREADY), id: id(), activities: ["water"] },
    { ...glcRow(RESISTED), id: id(), activities: [], still_wanted: true, outcome: "did-it-anyway" },
  ];
  for (const row of bad) assert.equal(await sqlState(asGlc(pg, row)), "23514", JSON.stringify(row));
});
