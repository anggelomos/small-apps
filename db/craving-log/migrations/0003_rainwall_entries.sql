CREATE TYPE "craving_log"."end_reason" AS ENUM('closed-tabs', 'ended-early', 'tabs-gone');--> statement-breakpoint
CREATE TYPE "craving_log"."kind" AS ENUM('craving', 'productive');--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "craving_log"."entries" DROP CONSTRAINT "entries_mode_consistent";--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ALTER COLUMN "craving" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ALTER COLUMN "mode" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ALTER COLUMN "outcome" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ALTER COLUMN "before" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ALTER COLUMN "trigger" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ADD COLUMN "kind" "craving_log"."kind" DEFAULT 'craving' NOT NULL;--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ADD COLUMN "duration_minutes" integer;--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ADD COLUMN "progress" text[];--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ADD COLUMN "end_reason" "craving_log"."end_reason";--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ADD CONSTRAINT "entries_craving_value" CHECK (COALESCE(CASE WHEN "craving_log"."entries"."source" = 'rainwall'
    THEN char_length("craving_log"."entries"."craving") <= 63 AND "craving_log"."entries"."craving" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    ELSE "craving_log"."entries"."craving" IN ('junk-food', 'porn', 'video-games', 'social-media', 'youtube') END, false));--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ADD CONSTRAINT "entries_mode_consistent" CHECK (COALESCE(CASE "craving_log"."entries"."kind"
    WHEN 'craving' THEN "craving_log"."entries"."mode" IS NOT NULL AND "craving_log"."entries"."outcome" IS NOT NULL
      AND "craving_log"."entries"."duration_minutes" IS NULL AND "craving_log"."entries"."progress" IS NULL AND "craving_log"."entries"."ended_at" IS NULL AND "craving_log"."entries"."end_reason" IS NULL
      AND (("craving_log"."entries"."before" IS NOT NULL AND "craving_log"."entries"."trigger" IS NOT NULL AND CASE "craving_log"."entries"."mode"
        WHEN 'already' THEN "craving_log"."entries"."outcome" = 'already-did-it' AND "craving_log"."entries"."still_wanted" IS NULL AND cardinality("craving_log"."entries"."activities") = 0
        ELSE "craving_log"."entries"."outcome" <> 'already-did-it' AND "craving_log"."entries"."still_wanted" IS NOT NULL AND cardinality("craving_log"."entries"."activities") > 0
          AND "craving_log"."entries"."still_wanted" = ("craving_log"."entries"."outcome" = 'did-it-anyway') END)
      -- RainWall's "Log craving and close": only the reason, resisted on the spot
      OR ("craving_log"."entries"."source" = 'rainwall' AND "craving_log"."entries"."mode" = 'want' AND "craving_log"."entries"."outcome" = 'resisted' AND "craving_log"."entries"."still_wanted" IS FALSE
        AND cardinality("craving_log"."entries"."activities") = 0 AND "craving_log"."entries"."before" IS NULL AND "craving_log"."entries"."trigger" IS NULL))
    ELSE "craving_log"."entries"."source" = 'rainwall' AND "craving_log"."entries"."mode" IS NULL AND "craving_log"."entries"."outcome" IS NULL AND "craving_log"."entries"."before" IS NULL AND "craving_log"."entries"."trigger" IS NULL
      AND "craving_log"."entries"."still_wanted" IS NULL AND cardinality("craving_log"."entries"."activities") = 0
      AND "craving_log"."entries"."duration_minutes" > 0 AND "craving_log"."entries"."progress" IS NOT NULL AND array_position("craving_log"."entries"."progress", NULL) IS NULL
      AND "craving_log"."entries"."ended_at" >= "craving_log"."entries"."happened_at" AND "craving_log"."entries"."end_reason" IS NOT NULL END, false));--> statement-breakpoint
CREATE POLICY "entries_app_insert" ON "craving_log"."entries" AS PERMISSIVE FOR INSERT TO "craving_log_writer" WITH CHECK ("craving_log"."entries"."source" = 'app' AND "craving_log"."entries"."kind" = 'craving');--> statement-breakpoint
CREATE POLICY "entries_rainwall_insert" ON "craving_log"."entries" AS PERMISSIVE FOR INSERT TO "craving_log_rainwall" WITH CHECK ("craving_log"."entries"."source" = 'rainwall');--> statement-breakpoint
DROP TYPE "craving_log"."craving";