-- craving_log_rainwall is the PostgREST role the RainWall extension's JWT names (created by the homelab new-api-role helper).
-- It can only add RainWall rows: no SELECT/UPDATE/DELETE, no say over notion_page_id, is_test or created_at,
-- and the entries_rainwall_insert policy holds it to source = 'rainwall'.
GRANT USAGE ON SCHEMA "craving_log" TO "craving_log_rainwall";--> statement-breakpoint
GRANT INSERT ("id", "source", "kind", "craving", "mode", "outcome", "why", "before", "trigger", "activities", "still_wanted", "happened_at", "duration_minutes", "progress", "ended_at", "end_reason") ON "craving_log"."entries" TO "craving_log_rainwall";
