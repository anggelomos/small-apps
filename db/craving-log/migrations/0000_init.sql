CREATE TYPE "craving_log"."activity" AS ENUM('brush-teeth', 'do-nothing', 'walk', 'water', 'cold-water', 'exercise');--> statement-breakpoint
CREATE TYPE "craving_log"."craving" AS ENUM('junk-food', 'porn', 'video-games', 'social-media', 'youtube');--> statement-breakpoint
CREATE TYPE "craving_log"."mode" AS ENUM('already', 'want');--> statement-breakpoint
CREATE TYPE "craving_log"."outcome" AS ENUM('already-did-it', 'resisted', 'did-it-anyway');--> statement-breakpoint
CREATE TYPE "craving_log"."source" AS ENUM('app', 'notion');--> statement-breakpoint
CREATE TABLE "craving_log"."entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" "craving_log"."source" DEFAULT 'app' NOT NULL,
	"notion_page_id" text,
	"is_test" boolean DEFAULT false NOT NULL,
	"craving" "craving_log"."craving" NOT NULL,
	"mode" "craving_log"."mode" NOT NULL,
	"outcome" "craving_log"."outcome" NOT NULL,
	"why" text NOT NULL,
	"before" text NOT NULL,
	"trigger" text NOT NULL,
	"activities" "craving_log"."activity"[] DEFAULT '{}' NOT NULL,
	"still_wanted" boolean,
	"happened_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entries_notion_page_id_unique" UNIQUE("notion_page_id"),
	CONSTRAINT "entries_mode_consistent" CHECK (CASE "craving_log"."entries"."mode"
    WHEN 'already' THEN "craving_log"."entries"."outcome" = 'already-did-it' AND "craving_log"."entries"."still_wanted" IS NULL AND cardinality("craving_log"."entries"."activities") = 0
    ELSE "craving_log"."entries"."outcome" <> 'already-did-it' AND "craving_log"."entries"."still_wanted" IS NOT NULL AND cardinality("craving_log"."entries"."activities") > 0
      AND "craving_log"."entries"."still_wanted" = ("craving_log"."entries"."outcome" = 'did-it-anyway') END),
	CONSTRAINT "entries_notion_page" CHECK (("craving_log"."entries"."source" = 'notion') = ("craving_log"."entries"."notion_page_id" IS NOT NULL))
);
