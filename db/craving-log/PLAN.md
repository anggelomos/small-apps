# Craving Log: Notion → self-hosted Supabase Postgres

## Findings
- Production (`main`) already runs the Notion version: `api/craving-log.js` posts one LogsDB page per finished flow.
- LogsDB has 2 `craving-log` rows, both `[TEST]` rows from 2026-10-19. No real entries yet, but more can arrive until cutover.
- The phone already sends `id: crypto.randomUUID()` with every entry. The server ignores it today.
- Vercel can't reach Postgres (127.0.0.1:5433). The only way in is PostgREST at `api-supabase.lomos.dev`, behind Kong
  (`apikey` must be the anon or service_role key) and a Cloudflare Access service-token policy.

## Schema (`craving_log`, Drizzle, migration owner = login role `craving_log`)
Provisioned with `scripts/new-project.sh craving_log` (schema + owner role, no anon access).

`craving_log.entries`
| column | type | notes |
| --- | --- | --- |
| id | uuid PK | the phone's entry id → idempotent retries |
| source | enum `app` / `notion` | `notion` = imported from LogsDB |
| notion_page_id | text unique null | import key, makes the import re-runnable |
| is_test | boolean default false | the `[TEST]` rows |
| craving | enum (5 cravings) | |
| mode | enum `already` / `want` | |
| outcome | enum `already-did-it` / `resisted` / `did-it-anyway` | |
| why, before, trigger | text not null | |
| activities | enum[] default `{}` | |
| still_wanted | boolean null | only for `want` |
| happened_at | timestamptz not null | the entry's `when` |
| created_at | timestamptz default now() | |

Check constraints mirror the validation (mode/outcome/activities consistency). Migrations: drizzle-kit `generate`
plus a small runner (same as Journal bot's) run locally as `craving_log`. There's no `CREATE SCHEMA` (the role
can't create one), and `schemaFilter`/`migrations.schema` stay `craving_log`.

## How the Vercel function authenticates (least privilege)
1. **Cloudflare Access**: a new service token, `small-apps craving-log`, added to the API Access policy.
   Its own token means it can be revoked without touching Journal bot. → Vercel `CRAVING_LOG_CF_ACCESS_CLIENT_ID/SECRET`.
2. **Kong**: `apikey` = `ANON_KEY` (anon has no grants on project schemas). Never the service_role key.
   → `CRAVING_LOG_SUPABASE_APIKEY`.
3. **PostgREST role**: a new NOLOGIN role `craving_log_writer` (`GRANT craving_log_writer TO authenticator`,
   created by supabase_admin). It gets `USAGE` on the schema and column-level `INSERT` on `entries` only:
   no SELECT, UPDATE, or DELETE, and nothing on `source`, `notion_page_id`, or `is_test`. The function sends
   `Authorization: Bearer <JWT {role: craving_log_writer}>`, signed with the stack's JWT secret and valid for one
   year, the same as the Access token. → `CRAVING_LOG_SUPABASE_JWT`.
   Worst case if every Vercel secret leaks: someone can insert craving rows. They can't read or delete anything.
4. Secrets live only in Vercel env (sensitive; Preview scoped to `feat/craving-log` first, then Production) and in
   mode-600 gitignored files (`homelab-stack/supabase/credentials/craving_log*.env`, `.local/` here).

## Function behavior (phone retry queue unchanged)
- `POST /rest/v1/entries` with `Content-Profile: craving_log`, `Prefer: return=minimal`.
- 201 → `{ ok: true }`. 409 duplicate key (same `id`, i.e. a retry after a lost response) → also `{ ok: true }`.
- Validation errors → 400 (same as today). Missing config, timeouts, Access/Kong/PostgREST errors → 502/503, so the phone keeps
  the entry and retries. The phone code and flow are untouched. Only the pending pill's tooltip drops the word "Notion".

## Migrating Notion entries
`scripts/craving-log-import.mjs`: reads LogsDB (`Type = craving-log`, read-only), parses the page body bullets,
inserts with `source = notion` and `ON CONFLICT (notion_page_id) DO NOTHING`, runs as `craving_log`, and then
reconciles the Notion count with the `source = notion` count. It's re-run at cutover to pick up entries written
in the meantime. Nothing in Notion is changed or deleted.

## Cutover and rollback
- Preview first: branch-scoped Preview env vars, an end-to-end POST through the real public path, and the row checked in Postgres.
- Production (after sign-off): add Production env vars, deploy, re-run the import, reconcile.
- Rollback: redeploy or promote the previous production deployment (Notion writer). Rows written to Postgres in
  between are replayed to Notion with `scripts/craving-log-rollback.mjs` (`source = app` rows, reusing the
  existing LogsDB page builder). Details are in `ROLLBACK.md`.

## Status
- Access service token: done by the user ("small-apps craving log Supabase API", own policy, expires 2027-10-24),
  in `credentials/small-apps-access.env` (0600).
- Schema, writer role (`scripts/new-api-role.sh craving_log writer` in homelab-stack), migrations, import: done.
- Preview verified end to end (deployed function → Access → Kong → PostgREST → row, retry = duplicate, phone queue
  flush in a browser). Preview env vars are scoped to `feat/craving-log`, and previews have their own `SESSION_SECRET`.
- Production cutover done 2026-10-24T20:43:25Z with the user's approval. The first real phone entry landed as
  `source = app`, and LogsDB got no new craving-log page. Steps followed:
  1. Add the five `CRAVING_LOG_*` vars to Production (same loader as Preview, `--environment production`, no branch).
  2. Merge `feat/craving-log` into `main` and push. `npm test` first. Vercel deploys, then `npx vercel ls small-apps --prod` and
     `node scripts/check-live.mjs`.
  3. Re-run `scripts/craving-log-import.mjs` to pick up LogsDB entries written before the cutover, then reconcile.
  4. Log one entry from the phone (the production `SESSION_SECRET` is sensitive and can't be read back) and check that
     it shows up as `source = app` in Studio and the pending pill stays hidden.
  5. Leave `NOTION_TOKEN` in place until the rollback window is over.

## RainWall rows (migrations 0002–0004)
The RainWall Chrome extension writes to the same table through PostgREST, with its own Access service token
("rainwall Supabase API") and its own NOLOGIN role `craving_log_rainwall` (`scripts/new-api-role.sh craving_log rainwall`).
- `source` gains `rainwall` (0002 is only the `ADD VALUE`; `runMigrations` commits each migration on its own, because
  Postgres can't use a new enum value in the transaction that added it).
- `craving` is now `text`: app/notion rows are still checked against the five Craving Log values, RainWall rows must
  be a site slug (`youtube`, `x`, `news-ycombinator`; `^[a-z0-9]+(-[a-z0-9]+)*$`, ≤ 63 chars).
- `kind` (`craving` default / `productive`). Productive rows are one per RainWall productive session, written when it
  ends: `why` = intention, `happened_at` = start, `duration_minutes` = total granted incl. extensions, `progress text[]`
  = every "How did it go?" answer in order, `ended_at`, `end_reason` (`closed-tabs` / `ended-early` / `tabs-gone`).
  Their mode/outcome/before/trigger are NULL, so those columns lost `NOT NULL`; the check still demands them on every
  craving row except RainWall's quick log ("Log craving and close": `want`/`resisted`, `still_wanted = false`, no
  context or activities).
- RLS is on, with one INSERT policy per API role: `craving_log_writer` → `source = 'app' AND kind = 'craving'`,
  `craving_log_rainwall` → `source = 'rainwall'`. The owner (these scripts) and service_role bypass it. Column grants:
  0001 (unchanged) and 0004. Neither role can SELECT, UPDATE or DELETE.
- The Craving Log function, phone app, import and rollback scripts are unchanged; existing rows keep every value.
