# Small Apps

A collection of small single-purpose web apps.

The root dashboard is installable as a standalone web app on Android and iPad.

## Apps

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

Each finished flow becomes one row in 📋 LogsDB in Notion (`Type` = `craving-log`, the craving and outcome as `Tags`, the answers as the page body). `api/craving-log.js` builds the row and writes it with `NOTION_TOKEN` (Vercel, Production, sensitive): an internal integration token with access to LogsDB only. If a write fails (offline, Notion down, token missing), the entry stays on the phone, a "1 pending" pill shows, and it's retried the next time the app opens or comes back online.

To set the token: create an internal integration at notion.so/profile/integrations (capabilities: read, update and insert content), connect it to LogsDB (••• → Connections), then:

```sh
npx vercel env add NOTION_TOKEN production --sensitive
npx vercel redeploy ang-small-apps.vercel.app --target production
```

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
