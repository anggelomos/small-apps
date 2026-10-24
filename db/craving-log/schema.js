// Drizzle is the only migration owner of the craving_log schema: edit here, then `npm run db:generate`.
// Values mirror CRAVINGS / ACTIVITIES / outcomes in api/_lib/craving-log.js.
import { sql } from "drizzle-orm";
import { boolean, check, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const cravingLog = pgSchema("craving_log");

export const craving = cravingLog.enum("craving", ["junk-food", "porn", "video-games", "social-media", "youtube"]);
export const mode = cravingLog.enum("mode", ["already", "want"]);
export const outcome = cravingLog.enum("outcome", ["already-did-it", "resisted", "did-it-anyway"]);
export const activity = cravingLog.enum("activity", ["brush-teeth", "do-nothing", "walk", "water", "cold-water", "exercise"]);
/** `app` rows come from the phone, `notion` rows were imported once from LogsDB */
export const source = cravingLog.enum("source", ["app", "notion"]);

export const entries = cravingLog.table("entries", {
  /** The phone's entry id, so a retried POST can't create a second row */
  id: uuid("id").primaryKey().defaultRandom(),
  source: source("source").notNull().default("app"),
  notionPageId: text("notion_page_id").unique(),
  isTest: boolean("is_test").notNull().default(false),
  craving: craving("craving").notNull(),
  mode: mode("mode").notNull(),
  outcome: outcome("outcome").notNull(),
  why: text("why").notNull(),
  before: text("before").notNull(),
  trigger: text("trigger").notNull(),
  activities: activity("activities").array().notNull().default(sql`'{}'`),
  stillWanted: boolean("still_wanted"),
  happenedAt: timestamp("happened_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("entries_mode_consistent", sql`CASE ${t.mode}
    WHEN 'already' THEN ${t.outcome} = 'already-did-it' AND ${t.stillWanted} IS NULL AND cardinality(${t.activities}) = 0
    ELSE ${t.outcome} <> 'already-did-it' AND ${t.stillWanted} IS NOT NULL AND cardinality(${t.activities}) > 0
      AND ${t.stillWanted} = (${t.outcome} = 'did-it-anyway') END`),
  check("entries_notion_page", sql`(${t.source} = 'notion') = (${t.notionPageId} IS NOT NULL)`),
]);
