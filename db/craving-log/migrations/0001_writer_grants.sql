-- craving_log_writer is the PostgREST role the Vercel function's JWT names (created by the homelab new-api-role helper).
-- It can only add phone entries: no SELECT/UPDATE/DELETE, and no say over source, notion_page_id, is_test or created_at.
GRANT USAGE ON SCHEMA "craving_log" TO "craving_log_writer";--> statement-breakpoint
GRANT INSERT ("id", "craving", "mode", "outcome", "why", "before", "trigger", "activities", "still_wanted", "happened_at") ON "craving_log"."entries" TO "craving_log_writer";
