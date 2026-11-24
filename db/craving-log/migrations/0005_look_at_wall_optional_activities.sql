ALTER TYPE "craving_log"."activity" ADD VALUE 'look-at-wall';--> statement-breakpoint
ALTER TABLE "craving_log"."entries" DROP CONSTRAINT "entries_mode_consistent";--> statement-breakpoint
ALTER TABLE "craving_log"."entries" ADD CONSTRAINT "entries_mode_consistent" CHECK (COALESCE(CASE "craving_log"."entries"."kind"
    WHEN 'craving' THEN "craving_log"."entries"."mode" IS NOT NULL AND "craving_log"."entries"."outcome" IS NOT NULL
      AND "craving_log"."entries"."duration_minutes" IS NULL AND "craving_log"."entries"."progress" IS NULL AND "craving_log"."entries"."ended_at" IS NULL AND "craving_log"."entries"."end_reason" IS NULL
      AND (("craving_log"."entries"."before" IS NOT NULL AND "craving_log"."entries"."trigger" IS NOT NULL AND CASE "craving_log"."entries"."mode"
        WHEN 'already' THEN "craving_log"."entries"."outcome" = 'already-did-it' AND "craving_log"."entries"."still_wanted" IS NULL AND cardinality("craving_log"."entries"."activities") = 0
        ELSE "craving_log"."entries"."outcome" <> 'already-did-it' AND "craving_log"."entries"."still_wanted" IS NOT NULL
          AND "craving_log"."entries"."still_wanted" = ("craving_log"."entries"."outcome" = 'did-it-anyway')
          -- resisted may skip the activities (Craving Log's "Log craving" on Try something first)
          AND (cardinality("craving_log"."entries"."activities") > 0 OR "craving_log"."entries"."outcome" = 'resisted') END)
      -- RainWall's "Log craving and close": only the reason, resisted on the spot
      OR ("craving_log"."entries"."source" = 'rainwall' AND "craving_log"."entries"."mode" = 'want' AND "craving_log"."entries"."outcome" = 'resisted' AND "craving_log"."entries"."still_wanted" IS FALSE
        AND cardinality("craving_log"."entries"."activities") = 0 AND "craving_log"."entries"."before" IS NULL AND "craving_log"."entries"."trigger" IS NULL))
    ELSE "craving_log"."entries"."source" = 'rainwall' AND "craving_log"."entries"."mode" IS NULL AND "craving_log"."entries"."outcome" IS NULL AND "craving_log"."entries"."before" IS NULL AND "craving_log"."entries"."trigger" IS NULL
      AND "craving_log"."entries"."still_wanted" IS NULL AND cardinality("craving_log"."entries"."activities") = 0
      AND "craving_log"."entries"."duration_minutes" > 0 AND "craving_log"."entries"."progress" IS NOT NULL AND array_position("craving_log"."entries"."progress", NULL) IS NULL
      AND "craving_log"."entries"."ended_at" >= "craving_log"."entries"."happened_at" AND "craving_log"."entries"."end_reason" IS NOT NULL END, false));