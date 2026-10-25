// Drizzle is the only migration owner of the morning_pages schema: edit here, then generate with
// `npx drizzle-kit generate --config drizzle.morning-pages.config.js`.
// char_count and word_count are computed by Postgres, so they always match the text and the API role can't set them.
// char_length counts code points, like the page's Array.from(text).length; words are runs of non-space, like the modal.
import { sql } from "drizzle-orm";
import { boolean, check, integer, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const MAX_CHARS = 50000; // mirrors MAX_CHARS in api/_lib/morning-pages.js

export const morningPages = pgSchema("morning_pages");

export const entries = morningPages.table("entries", {
  /** The page's entry id, so a retried send can't create a second row */
  id: uuid("id").primaryKey().defaultRandom(),
  text: text("text").notNull(),
  charCount: integer("char_count").generatedAlwaysAs(sql`char_length("text")`),
  wordCount: integer("word_count").generatedAlwaysAs(sql`regexp_count("text", '\\S+')`),
  /** The writer's IANA time zone, e.g. America/Montevideo */
  timeZone: text("time_zone").notNull(),
  isTest: boolean("is_test").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("entries_text_not_blank", sql`${t.text} ~ '\\S'`),
  check("entries_text_max", sql`char_length(${t.text}) <= ${sql.raw(String(MAX_CHARS))}`),
  check("entries_time_zone", sql`${t.timeZone} ~ '^[A-Za-z0-9_+/-]{1,64}$'`),
]);
