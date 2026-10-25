-- morning_pages_writer is the PostgREST role the Vercel function's JWT names (created by the homelab new-api-role helper).
-- It can only add entries: no SELECT/UPDATE/DELETE, and no say over the counts, is_test or created_at.
GRANT USAGE ON SCHEMA "morning_pages" TO "morning_pages_writer";--> statement-breakpoint
GRANT INSERT ("id", "text", "time_zone") ON "morning_pages"."entries" TO "morning_pages_writer";
