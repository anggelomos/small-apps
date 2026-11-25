-- craving_log_glc is the PostgREST role for the GLC - Mental Health bot (POST /api/craving-log-bot), made by the homelab
-- new-api-role helper. It can only add full-form craving rows: no SELECT/UPDATE/DELETE, no say over notion_page_id,
-- is_test, kind or created_at, and entries_glc_insert holds it to source = 'glc-mental-health' AND kind = 'craving'.
-- The unchanged entries_mode_consistent check gives this source no quick-log exception: before and trigger stay required.
CREATE POLICY "entries_glc_insert" ON "craving_log"."entries" AS PERMISSIVE FOR INSERT TO "craving_log_glc" WITH CHECK ("craving_log"."entries"."source" = 'glc-mental-health' AND "craving_log"."entries"."kind" = 'craving');--> statement-breakpoint
GRANT USAGE ON SCHEMA "craving_log" TO "craving_log_glc";--> statement-breakpoint
GRANT INSERT ("id", "craving", "mode", "outcome", "why", "before", "trigger", "activities", "still_wanted", "happened_at", "source") ON "craving_log"."entries" TO "craving_log_glc";
