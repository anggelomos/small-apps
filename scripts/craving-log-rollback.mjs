// Rollback helper: replays phone entries stored in Postgres since a cutover time back to LogsDB in Notion.
// Dry run by default; --apply creates the pages. Nothing in Postgres is changed. See db/craving-log/ROLLBACK.md.
//   NOTION_ENV_FILE=path/to/0600.env node scripts/craving-log-rollback.mjs --since 2026-10-25T00:00:00Z [--apply]
import { and, asc, eq, gte } from "drizzle-orm";
import { notionPage } from "../api/_lib/craving-log.js";
import { connectOwner, notionToken } from "../db/craving-log/local.js";
import { createNotionPage } from "../db/craving-log/notion.js";
import { entries } from "../db/craving-log/schema.js";

const args = process.argv.slice(2);
const since = new Date(args[args.indexOf("--since") + 1] ?? "");
if (!args.includes("--since") || Number.isNaN(since.getTime())) throw new Error("usage: --since <ISO date-time> [--apply]");
const apply = args.includes("--apply");

const { db, pool } = connectOwner();
try {
  const rows = await db.select().from(entries)
    .where(and(eq(entries.source, "app"), gte(entries.createdAt, since))).orderBy(asc(entries.createdAt));
  console.log(`${rows.length} phone entries stored since ${since.toISOString()}${apply ? "" : " (dry run, pass --apply to write them to Notion)"}`);
  if (apply) {
    const token = notionToken();
    for (const r of rows) {
      const entry = { id: r.id, craving: r.craving, mode: r.mode, outcome: r.outcome, why: r.why, before: r.before, trigger: r.trigger,
        when: r.happenedAt.getTime(), activities: r.activities, stillWanted: r.stillWanted };
      console.log(`${r.id} -> ${await createNotionPage(token, notionPage(entry))}`);
    }
  }
} finally {
  await pool.end();
}
