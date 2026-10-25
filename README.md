# Small Apps

A collection of small single-purpose web apps.

The root dashboard is installable as a standalone web app on Android and iPad.

## Apps

- [Brush Timer](./brush-timer/) - A guided tooth-brushing timer: six zones plus the tongue, with sound and vibration cues. Works offline.
- [Meal Prep](./meal-prep/) - A weekly meal planner and ingredient totaler.
- [Meal Prep Cook](./meal-prep-cook/) - Calculates water, oil, salt, and spices for meal prepping rice, chicken, beef, or fish.
- [QR Maker](./qr-code/) - Generates rounded white PNG QR codes from URLs.

## Private apps

Private apps live under `private/` and only show up after logging in with a code from an authenticator app (TOTP). Logged out, they don't exist: `middleware.js` answers `/private/*` with a 404 and `/api/me` with a 401, and the public pages never mention them. The way in isn't linked anywhere.

- `middleware.js` guards `/private/*` and `/api/me`, and renews the session cookie once a day on visits.
- `api/login.js` checks the 6-digit code and sets a signed, HTTP-only session cookie that lasts 400 days.
- `api/logout.js` clears the cookie on the current device.
- `api/me.js` tells the dashboard it's logged in, and the dashboard then loads `private/session.js` (private app cards, the logout button).
- A Vercel Firewall rate-limit rule allows 5 `POST /api/login` requests per 10 minutes per IP.

Environment variables (Vercel, Production, sensitive): `TOTP_SECRET` (base32) and `SESSION_SECRET`. Blob tokens come from the connected stores.

### Add a private app

1. Create `private/{app-name}/index.html` with `<meta name="robots" content="noindex, nofollow">`.
2. Add its card to `PRIVATE_APPS` in `private/session.js`.
3. If it needs private API routes, add them to the `middleware.js` matcher and check the session in the function too.

### Morning visualization audio

The MP3 lives in a private Vercel Blob store (`small-apps-private`, connected to the project in Production with the `MORNING_VISUALIZATION_` prefix, so its token is `MORNING_VISUALIZATION_READ_WRITE_TOKEN`) at `morning-visualization/audio.mp3`. It has no public URL: `api/morning-visualization/audio.js` streams it to logged-in sessions only, with Range support for seeking. It's never committed, and the service worker never caches it.

To replace it (the app always plays the current file):

```sh
npx vercel env pull /tmp/sa.env --environment production
MORNING_VISUALIZATION_READ_WRITE_TOKEN=$(grep ^MORNING_VISUALIZATION_READ_WRITE_TOKEN= /tmp/sa.env | cut -d= -f2- | tr -d '"') node scripts/upload-morning-visualization.mjs path/to/audio.mp3
shred -u /tmp/sa.env
```

### Craving Log

Each finished flow becomes one row in `craving_log.entries` in the self-hosted Supabase Postgres on lomos-local, keyed by the id the phone gives each entry (so retries can't duplicate). `api/craving-log.js` inserts it through PostgREST at `api-supabase.lomos.dev` with three narrow credentials: a Cloudflare Access service token for small-apps, the Kong anon key (no grants on project schemas), and a JWT for `craving_log_writer`, a role that can only INSERT phone entries (no read, update or delete). If a write fails (offline, database or tunnel down, env missing), the entry stays on the phone, a "1 pending" pill shows, and it's retried the next time the app opens or comes back online.

Environment variables (Vercel, sensitive): `CRAVING_LOG_SUPABASE_URL`, `CRAVING_LOG_SUPABASE_APIKEY`, `CRAVING_LOG_SUPABASE_JWT`, `CRAVING_LOG_CF_ACCESS_CLIENT_ID`, `CRAVING_LOG_CF_ACCESS_CLIENT_SECRET`. Their sources are the 0600 files in `~/home-server-configs/homelab-stack/supabase/` (`.env` `ANON_KEY`, `credentials/craving_log_writer-jwt.env`, `credentials/small-apps-access.env`); load them from there, never paste them. The JWT and Access token both expire 2027-10-24.

Schema and migrations (Drizzle, owned by the `craving_log` role) are in `db/craving-log/`. On lomos-local:

```sh
npx drizzle-kit generate                 # after editing db/craving-log/schema.js
node scripts/craving-log-migrate.mjs     # applies them as the craving_log owner
node scripts/craving-log-verify.mjs      # end-to-end check through the public path (deletes its probe row)
NOTION_ENV_FILE=path/to/0600.env node scripts/craving-log-import.mjs   # LogsDB → Postgres, re-runnable, reconciles
```

Entries before the move live in LogsDB too (`Type` = `craving-log`); the import copied them as `source = notion`. Rollback: `db/craving-log/ROLLBACK.md`.

### Morning Pages

A blank page for morning pages. The counter turns green at the minimum (1,600 by default; hold the counter to change it on this device), the send button appears, and a confirmed send becomes one row in `morning_pages.entries` in the self-hosted Supabase Postgres on lomos-local. The page keeps the draft in localStorage until the server confirms the save, with a send id kept alongside it, so a retry after a lost response is a duplicate, not a second row. Postgres computes `char_count` and `word_count`. `api/morning-pages.js` inserts through PostgREST at `api-supabase.lomos.dev` with the same three narrow credentials as Craving Log, but its own: a Cloudflare Access service token for Morning Pages, the Kong anon key, and a JWT for `morning_pages_writer`, a role that can only INSERT `id`, `text` and `time_zone`.

Environment variables (Vercel, sensitive): `MORNING_PAGES_SUPABASE_URL`, `MORNING_PAGES_SUPABASE_APIKEY`, `MORNING_PAGES_SUPABASE_JWT`, `MORNING_PAGES_CF_ACCESS_CLIENT_ID`, `MORNING_PAGES_CF_ACCESS_CLIENT_SECRET`. Their sources are the 0600 files in `~/home-server-configs/homelab-stack/supabase/` (`.env` `ANON_KEY`, `credentials/morning_pages_writer-jwt.env`, `credentials/small-apps-morning-pages-access.env`); load them from there, never paste them. The JWT expires 2027-10-25.

Schema and migrations (Drizzle, owned by the `morning_pages` role) are in `db/morning-pages/`, with their own config. On lomos-local:

```sh
npx drizzle-kit generate --config drizzle.morning-pages.config.js   # after editing db/morning-pages/schema.js
node scripts/morning-pages-migrate.mjs                              # applies them as the morning_pages owner
node scripts/morning-pages-verify.mjs                               # end-to-end check through the public path (deletes its probe row)
```

There's no history view: read entries in Supabase Studio.

### Log out everywhere

Rotating the signing secret invalidates every session cookie at once:

```sh
openssl rand -base64 32 | tr -d '\n' > /tmp/session_secret
npx vercel env rm SESSION_SECRET production --yes
npx vercel env add SESSION_SECRET production --sensitive --yes < /tmp/session_secret
shred -u /tmp/session_secret
npx vercel redeploy ang-small-apps.vercel.app --target production
```

Sessions stop working as soon as the new deployment is live.

### Replace the authenticator secret

Generate a new base32 secret (20 random bytes), scan its `otpauth://totp/Small%20Apps:ang?secret=...&issuer=Small%20Apps` QR code in the authenticator app, then store it with the same `vercel env rm` / `vercel env add --sensitive` steps as `TOTP_SECRET`, and redeploy. Never commit or paste the secret.

## Development

- `npm test` runs the unit tests (TOTP, cookie signing, middleware gating, login/logout, and a scan for private mentions in public files).
- `node scripts/check-live.mjs [url]` runs logged-out checks against a deployment. Add `--rate-limit` to also confirm the firewall rule (it locks login from your IP for up to 10 minutes).
- Pushing to `main` deploys to production through the Vercel Git integration.
