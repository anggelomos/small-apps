# Craving Log: rolling back to Notion

Cutover: 2026-10-24T20:43:25Z (`main` at eec213a, production `small-apps-geicomdc3`). The last Notion-writing
production deployment is `small-apps-7hyord08l-angelo-mosqueras-projects-9f6e0f6c.vercel.app`. LogsDB had 2
craving-log pages (both `[TEST]`) at cutover, both imported. Later deployments (e.g. `small-apps-pj05wsk8e`,
which added brush-timer) also store in Postgres; promoting `7hyord08l` would drop those later apps too, so for
anything but an emergency prefer reverting the craving-log storage commit on `main`.

Nothing in Notion was changed or deleted by the move, and the phone keeps unsent entries until a save succeeds,
so rolling back only means putting the Notion writer back and copying over what Postgres received in between.

1. **Put the Notion writer back in production.** Either promote the last Notion deployment
   (`npx vercel ls small-apps --prod`, then `npx vercel promote <url>`; the cutover deployment's predecessor, which
   was `small-apps-7hyord08l-angelo-mosqueras-projects-9f6e0f6c.vercel.app` when the preview was verified), or
   `git revert` the storage commit(s) on `main` and push. `NOTION_TOKEN` stays set in Production; don't remove it
   until the Postgres version has run without issues for a while.
2. **Copy phone entries saved to Postgres since the cutover back to LogsDB** (on lomos-local):
   ```sh
   NOTION_ENV_FILE=path/to/0600.env node scripts/craving-log-rollback.mjs --since <cutover ISO time>          # dry run: count
   NOTION_ENV_FILE=path/to/0600.env node scripts/craving-log-rollback.mjs --since <cutover ISO time> --apply  # writes pages
   ```
   It only reads `source = app` rows and builds the same LogsDB pages the old function did. Run `--apply` once.
3. **Optional cleanup** (only if the database won't be used again): revoke the API path without touching data:
   `REVOKE craving_log_writer FROM authenticator;` as supabase_admin, delete the Vercel `CRAVING_LOG_*` env vars,
   and revoke the "small-apps craving log Supabase API" service token in Cloudflare Access. The schema and rows stay
   (and stay in the nightly R2 backups).

Rolling *forward* again later: redeploy the Postgres version and re-run `scripts/craving-log-import.mjs`. It picks up
LogsDB pages written in the meantime (the replayed pages from step 2 would come back as `source = notion` duplicates
of their `source = app` rows; delete those Notion pages first, or skip the re-import for that window).

## Removing RainWall's access (migrations 0002–0004)
RainWall rows are `source = 'rainwall'` and never touch the phone's rows.
1. Stop new rows: `REVOKE craving_log_rainwall FROM authenticator;` as supabase_admin, and revoke the
   "rainwall Supabase API" service token in Cloudflare Access. The extension keeps unsent rows locally and retries.
2. Optionally remove the rows as the owner: `DELETE FROM craving_log.entries WHERE source = 'rainwall';`.
3. Only after step 2 could `craving` go back to the old enum (a new migration: drop `entries_craving_value`,
   recreate the type, `ALTER COLUMN craving TYPE craving_log.craving USING craving::craving_log.craving`). The
   `rainwall` source value, `kind` and the productive columns are harmless to leave in place.
