import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { dbRow, notionPage, validateEntry } from "../api/_lib/craving-log.js";
import { runMigrations } from "../db/craving-log/migrate.js";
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

// The same SQL shape PostgREST runs for the function's JSON body, as craving_log_writer.
async function insertAsWriter(pg, row) {
  const cols = Object.keys(row).map((c) => `"${c}"`).join(", ");
  await pg.query("SET ROLE craving_log_writer");
  try {
    await pg.query(
      `INSERT INTO craving_log.entries (${cols}) SELECT ${cols} FROM json_populate_recordset(null::craving_log.entries, $1::json)`,
      [JSON.stringify([row])],
    );
  } finally {
    await pg.query("RESET ROLE");
  }
}

async function freshDb() {
  const pg = new PGlite();
  // What the homelab helpers create: the owner role's schema and the NOLOGIN API role.
  await pg.exec("CREATE SCHEMA craving_log; CREATE ROLE craving_log_writer NOLOGIN;");
  const db = drizzle({ client: pg });
  assert.equal(await runMigrations(db), 2);
  assert.equal(await runMigrations(db), 0);
  return pg;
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
    { ...dbRow(entryOf(RESISTED)), id: id(), activities: [] },
    { ...dbRow(entryOf(RESISTED)), id: id(), still_wanted: null },
    { ...dbRow(entryOf(RESISTED)), id: id(), still_wanted: true },
  ];
  for (const row of bad) assert.equal(await sqlState(insertAsWriter(pg, row)), "23514", JSON.stringify(row));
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
  for (const body of [ALREADY, RESISTED, { ...RESISTED, stillWanted: true, outcome: "did-it-anyway", activities: ["brush-teeth", "do-nothing", "cold-water", "exercise"] }]) {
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
  const page = pageFromNotion(ALREADY.id, entryOf(RESISTED));
  page.children = page.children.filter((b) => !b.bulleted_list_item.rich_text[0].plain_text.startsWith("Activities"));
  assert.throws(() => entryFromNotionPage(page), /activities/);
});
