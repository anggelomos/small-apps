// Copies every `craving-log` page in LogsDB into craving_log.entries (source = notion), then reconciles.
// Read-only on Notion; safe to re-run (pages already imported are skipped). Runs on lomos-local as the craving_log owner.
//   NOTION_ENV_FILE=path/to/0600.env node scripts/craving-log-import.mjs
import { eq } from "drizzle-orm";
import { connectOwner, notionToken } from "../db/craving-log/local.js";
import { entryFromNotionPage, exportCravingPages } from "../db/craving-log/notion.js";
import { entries } from "../db/craving-log/schema.js";

const pages = await exportCravingPages(notionToken());
const parsed = pages.map((page) => ({ page, ...entryFromNotionPage(page) }));
const { db, pool } = connectOwner();
try {
  let inserted = 0;
  for (const { page, entry, isTest } of parsed) {
    const rows = await db.insert(entries).values({
      id: entry.id, source: "notion", notionPageId: page.id, isTest,
      craving: entry.craving, mode: entry.mode, outcome: entry.outcome, why: entry.why, before: entry.before, trigger: entry.trigger,
      activities: entry.mode === "want" ? entry.activities : [], stillWanted: entry.mode === "want" ? entry.stillWanted : null,
      happenedAt: new Date(entry.when),
    }).onConflictDoNothing().returning({ id: entries.id });
    inserted += rows.length;
  }

  const stored = new Map((await db.select().from(entries).where(eq(entries.source, "notion"))).map((r) => [r.notionPageId, r]));
  const storedCount = stored.size;
  const problems = [];
  for (const { page, entry, isTest } of parsed) {
    const row = stored.get(page.id);
    if (!row) { problems.push(`${page.id}: missing in Postgres`); continue; }
    const same = row.craving === entry.craving && row.outcome === entry.outcome && row.why === entry.why && row.before === entry.before
      && row.trigger === entry.trigger && row.happenedAt.getTime() === entry.when && row.isTest === isTest
      && JSON.stringify(row.activities) === JSON.stringify(entry.mode === "want" ? entry.activities : []);
    if (!same) problems.push(`${page.id}: differs from Notion`);
    stored.delete(page.id);
  }
  for (const id of stored.keys()) problems.push(`${id}: in Postgres but no longer a craving-log page in Notion`);

  const tests = parsed.filter((p) => p.isTest).length;
  console.log(`Notion craving-log pages: ${pages.length} (${tests} [TEST]) | inserted now: ${inserted} | Postgres source=notion: ${storedCount}`);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  } else console.log("reconciled: every Notion page matches one Postgres row");
} finally {
  await pool.end();
}
