CREATE TABLE "morning_pages"."entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"text" text NOT NULL,
	"char_count" integer GENERATED ALWAYS AS (char_length("text")) STORED,
	"word_count" integer GENERATED ALWAYS AS (regexp_count("text", '\S+')) STORED,
	"time_zone" text NOT NULL,
	"is_test" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entries_text_not_blank" CHECK ("morning_pages"."entries"."text" ~ '\S'),
	CONSTRAINT "entries_text_max" CHECK (char_length("morning_pages"."entries"."text") <= 50000),
	CONSTRAINT "entries_time_zone" CHECK ("morning_pages"."entries"."time_zone" ~ '^[A-Za-z0-9_+/-]{1,64}$')
);
