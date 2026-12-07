# AGENTS.md

## Objective
This repo hosts small public apps for personal use. Each app must live in its own folder, be linked from the root apps dashboard, and be kept as simple as possible. Prefer a single `index.html` per app unless a larger structure is clearly needed.

## App Structure
- Root dashboard: `index.html`.
- App folders: `{app-name}/index.html`, for example `rice-cook/index.html`.
- Every app needs its own dashboard card, simple logo, and page icon/favicon.
- Keep app-specific constants near the top of the app HTML so values are easy to tune.

## Style
- Use a clean, modern, mostly white aesthetic as OpenAI's or Stripe's aesthetic: black text, soft gray borders, subtle shadows, and restrained accent color.
- Favor mobile-first layouts, generous spacing, large touch targets, and readable numeric outputs.
- Dashboard app cards should be square grid tiles with an icon, short title, and compact description.
- Dashboard app card descriptions must be 65 characters or less.
- App pages should feel utilitarian and calm: concise copy, clear sections, no dense explanations.

## Development
- Before edits, inspect current files and preserve existing simple static patterns.
- For each new app or update, validate core calculations/interactions locally where possible.
- After finishing, run `git status --short`.
- Commit, push to `main` and deploy (desplegar) every completed change directly, without waiting for the user's confirmation, including changes requested through his other bots. The user's phone confirmation marks a change as done; it never gates the deploy.
- Ask before creating branches or PRs, and before any force-push.
- Bump the service-worker cache (`CACHE_VERSION` in `sw.js`) on every app change. Docs-only edits don't need a bump.

## Deployment
The Vercel project is connected to the GitHub repo, so pushing to `main` deploys to production. Do it directly, without waiting for confirmation:
1. `npm test`
2. `git add ...`
3. `git commit -m "type(app-name) - short message"`
4. `git push origin HEAD:main` (fast-forward only, never force)
5. Check the deployment is Ready (`npx vercel ls small-apps --prod`), then run `node scripts/check-live.mjs`.

Private apps: see the README. Never commit secrets, and never put the hidden login keyword or path in public files or the README.

Commit examples:
- `feat(rice-cook) - add seasoning toggle`
- `fix(rice-cook) - handle small metric values`
- `style(dashboard) - tighten app card layout`
