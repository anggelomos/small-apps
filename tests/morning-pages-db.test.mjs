import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { validateEntry } from "../api/_lib/morning-pages.js";
import { runMigrations } from "../db/morning-pages/migrate.js";

// The same SQL shape PostgREST runs for the function's JSON body, as morning_pages_writer.
async function insertAsWriter(pg, row) {
  const cols = Object.keys(row).map((c) => `"${c}"`).join(", ");
  await pg.query("SET ROLE morning_pages_writer");
  try {
    await pg.query(
      `INSERT INTO morning_pages.entries (${cols}) SELECT ${cols} FROM json_populate_recordset(null::morning_pages.entries, $1::json)`,
      [JSON.stringify([row])],
    );
  } finally {
    await pg.query("RESET ROLE");
  }
}

async function freshDb() {
  const pg = new PGlite();
  // What the homelab helpers create: the owner role's schema and the NOLOGIN API role.
  await pg.exec("CREATE SCHEMA morning_pages; CREATE ROLE morning_pages_writer NOLOGIN;");
  const db = drizzle({ client: pg });
  assert.equal(await runMigrations(db), 2);
  assert.equal(await runMigrations(db), 0);
  return pg;
}

const sqlState = async (promise) => {
  try { await promise; } catch (e) { return e.code; }
  return null;
};

const rowOf = (text, id = crypto.randomUUID()) => validateEntry({ id, text, timeZone: "America/Montevideo" }).entry;
// The page's counts (index.html): characters = code points, words = runs of non-space.
const pageChars = (s) => Array.from(s).length;
const pageWords = (s) => (s.trim().match(/\S+/g) || []).length;

test("db: Postgres counts characters and words the same way the page does", async () => {
  const pg = await freshDb();
  const texts = [
    "Hola.",
    "  Café con leche,\n\nseñal débil — ok?  ",
    "emoji ☕☕ and 👍🏽 count by code point",
    "tabs\tand\nnew lines\r\nstill split words",
  ];
  for (const t of texts) await insertAsWriter(pg, rowOf(t));
  const { rows } = await pg.query("SELECT text, char_count, word_count, time_zone, is_test, created_at FROM morning_pages.entries");
  assert.equal(rows.length, texts.length);
  for (const r of rows) {
    assert.equal(r.char_count, pageChars(r.text), r.text);
    assert.equal(r.word_count, pageWords(r.text), r.text);
    assert.equal(r.time_zone, "America/Montevideo");
    assert.equal(r.is_test, false);
    assert.ok(r.created_at instanceof Date);
  }
});

test("db: the writer can insert once, and can't read, change, delete or forge counts and flags", async () => {
  const pg = await freshDb();
  const row = rowOf("First page of the day.");
  await insertAsWriter(pg, row);
  assert.equal(await sqlState(insertAsWriter(pg, row)), "23505"); // the function's "already saved"

  await pg.query("SET ROLE morning_pages_writer");
  for (const q of ["SELECT 1 FROM morning_pages.entries", "UPDATE morning_pages.entries SET text = 'x'", "DELETE FROM morning_pages.entries"]) {
    assert.equal(await sqlState(pg.query(q)), "42501", q);
  }
  await pg.query("RESET ROLE");
  for (const extra of [{ is_test: true }, { created_at: "2020-01-01T00:00:00Z" }]) {
    assert.equal(await sqlState(insertAsWriter(pg, { ...rowOf("Forged."), ...extra })), "42501", JSON.stringify(extra));
  }
  // Generated columns can't be written by anyone.
  assert.equal(await sqlState(pg.query("INSERT INTO morning_pages.entries (text, time_zone, char_count) VALUES ('x', 'UTC', 1)")), "428C9");
});

test("db: checks reject blank text, text over the limit and odd time zones", async () => {
  const pg = await freshDb();
  const ins = (text, zone = "UTC") => pg.query("INSERT INTO morning_pages.entries (text, time_zone) VALUES ($1, $2)", [text, zone]);
  assert.equal(await sqlState(ins(" \n ")), "23514");
  assert.equal(await sqlState(ins("a".repeat(50001))), "23514");
  assert.equal(await sqlState(ins("ok", "x'; drop")), "23514");
  assert.equal(await sqlState(ins("☕".repeat(50000))), null);
});
