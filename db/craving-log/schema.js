// Drizzle is the only migration owner of the craving_log schema: edit here, then `npm run db:generate`.
// Values mirror CRAVINGS / ACTIVITIES / outcomes in api/_lib/craving-log.js.
import { sql } from "drizzle-orm";
import { boolean, check, integer, pgPolicy, pgRole, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const cravingLog = pgSchema("craving_log");

/** The phone's cravings. `craving` is text so RainWall can store a site slug; app/notion rows stay limited to these. */
export const CRAVINGS = ["junk-food", "porn", "video-games", "social-media", "youtube"];
/** A RainWall site slug, e.g. `youtube` or `news-ycombinator` (at most 63 characters). */
export const SLUG_PATTERN = "^[a-z0-9]+(-[a-z0-9]+)*$";

export const mode = cravingLog.enum("mode", ["already", "want"]);
export const outcome = cravingLog.enum("outcome", ["already-did-it", "resisted", "did-it-anyway"]);
export const activity = cravingLog.enum("activity", ["brush-teeth", "do-nothing", "walk", "water", "cold-water", "exercise", "look-at-wall"]);
/**
 * `app` rows come from the phone, `notion` rows were imported once from LogsDB, `rainwall` rows come from the RainWall
 * extension, `glc-mental-health` rows come from the GLC - Mental Health bot (POST /api/craving-log-bot)
 */
export const source = cravingLog.enum("source", ["app", "notion", "rainwall", "glc-mental-health"]);
/** `productive` rows are RainWall productive sessions, one per session */
export const kind = cravingLog.enum("kind", ["craving", "productive"]);
export const endReason = cravingLog.enum("end_reason", ["closed-tabs", "ended-early", "tabs-gone"]);

// NOLOGIN PostgREST roles made by the homelab new-api-role helper; grants live in the hand-written migrations.
export const writer = pgRole("craving_log_writer").existing();
export const rainwall = pgRole("craving_log_rainwall").existing();
export const glc = pgRole("craving_log_glc").existing();

export const entries = cravingLog.table("entries", {
  /** The phone's entry id (or RainWall's event/session id), so a retried POST can't create a second row */
  id: uuid("id").primaryKey().defaultRandom(),
  source: source("source").notNull().default("app"),
  kind: kind("kind").notNull().default("craving"),
  notionPageId: text("notion_page_id").unique(),
  isTest: boolean("is_test").notNull().default(false),
  /** One of CRAVINGS, or for RainWall rows the site slug */
  craving: text("craving").notNull(),
  mode: mode("mode"),
  outcome: outcome("outcome"),
  /** The reason (craving rows) or the intention (productive rows) */
  why: text("why").notNull(),
  before: text("before"),
  trigger: text("trigger"),
  activities: activity("activities").array().notNull().default(sql`'{}'`),
  stillWanted: boolean("still_wanted"),
  /** When the craving happened, or when the productive session started */
  happenedAt: timestamp("happened_at", { withTimezone: true }).notNull(),
  /** Productive rows: total minutes granted, including every extension */
  durationMinutes: integer("duration_minutes"),
  /** Productive rows: every "How did it go?" answer, in order */
  progress: text("progress").array(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  endReason: endReason("end_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // COALESCE: a CHECK that evaluates to NULL passes, so every branch must come out true or false.
  check("entries_mode_consistent", sql`COALESCE(CASE ${t.kind}
    WHEN 'craving' THEN ${t.mode} IS NOT NULL AND ${t.outcome} IS NOT NULL
      AND ${t.durationMinutes} IS NULL AND ${t.progress} IS NULL AND ${t.endedAt} IS NULL AND ${t.endReason} IS NULL
      AND ((${t.before} IS NOT NULL AND ${t.trigger} IS NOT NULL AND CASE ${t.mode}
        WHEN 'already' THEN ${t.outcome} = 'already-did-it' AND ${t.stillWanted} IS NULL AND cardinality(${t.activities}) = 0
        ELSE ${t.outcome} <> 'already-did-it' AND ${t.stillWanted} IS NOT NULL
          AND ${t.stillWanted} = (${t.outcome} = 'did-it-anyway')
          -- resisted may skip the activities (Craving Log's "Log craving" on Try something first)
          AND (cardinality(${t.activities}) > 0 OR ${t.outcome} = 'resisted') END)
      -- RainWall's "Log craving and close": only the reason, resisted on the spot
      OR (${t.source} = 'rainwall' AND ${t.mode} = 'want' AND ${t.outcome} = 'resisted' AND ${t.stillWanted} IS FALSE
        AND cardinality(${t.activities}) = 0 AND ${t.before} IS NULL AND ${t.trigger} IS NULL))
    ELSE ${t.source} = 'rainwall' AND ${t.mode} IS NULL AND ${t.outcome} IS NULL AND ${t.before} IS NULL AND ${t.trigger} IS NULL
      AND ${t.stillWanted} IS NULL AND cardinality(${t.activities}) = 0
      AND ${t.durationMinutes} > 0 AND ${t.progress} IS NOT NULL AND array_position(${t.progress}, NULL) IS NULL
      AND ${t.endedAt} >= ${t.happenedAt} AND ${t.endReason} IS NOT NULL END, false)`),
  check("entries_craving_value", sql`COALESCE(CASE WHEN ${t.source} = 'rainwall'
    THEN char_length(${t.craving}) <= 63 AND ${t.craving} ~ ${sql.raw(`'${SLUG_PATTERN}'`)}
    ELSE ${t.craving} IN (${sql.raw(CRAVINGS.map((c) => `'${c}'`).join(", "))}) END, false)`),
  check("entries_notion_page", sql`(${t.source} = 'notion') = (${t.notionPageId} IS NOT NULL)`),
  // Each API role may only add rows for its own source; the owner and service_role bypass RLS.
  pgPolicy("entries_app_insert", { for: "insert", to: writer, withCheck: sql`${t.source} = 'app' AND ${t.kind} = 'craving'` }),
  pgPolicy("entries_rainwall_insert", { for: "insert", to: rainwall, withCheck: sql`${t.source} = 'rainwall'` }),
  pgPolicy("entries_glc_insert", { for: "insert", to: glc, withCheck: sql`${t.source} = 'glc-mental-health' AND ${t.kind} = 'craving'` }),
]);
