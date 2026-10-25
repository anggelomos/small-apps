// Logged-out checks against a deployment: node scripts/check-live.mjs [base-url] [--rate-limit]
// --rate-limit sends wrong codes until a 429 comes back, which locks login from this IP for up to 10 min.
const base = (process.argv.slice(2).find((arg) => arg.startsWith("http")) || "https://ang-small-apps.vercel.app").replace(/\/$/, "");
const checkRateLimit = process.argv.includes("--rate-limit");
const FORBIDDEN = /private|log ?out|log ?in|enter your code|__Host-/i;
let failures = 0;

function check(ok, label) {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
}

const status = async (path, init) => (await fetch(base + path, { redirect: "manual", ...init })).status;
const login = (code, origin = base) => fetch(base + "/api/login", {
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({ code }),
});

for (const path of ["/", "/sw.js", "/manifest.webmanifest"]) {
  const res = await fetch(base + path);
  const text = await res.text();
  check(res.status === 200 && !FORBIDDEN.test(text), `${path} is 200 with no private mentions`);
}

for (const path of ["/private", "/private/", "/private/app/", "/private/app/index.html", "/private/session.js",
  "/%70rivate/app/", "/PRIVATE/app/", "/private%2Fapp/"]) {
  const code = await status(path);
  check(code === 404 || code === 401, `${path} is ${code}`);
}
for (const path of ["//private/app/", "/./private/app/"]) {
  const code = await status(path, { redirect: "follow" });
  check(code === 404 || code === 401, `${path} (following redirects) is ${code}`);
}
check((await status("/api/me")) === 401, "/api/me is 401");
for (const path of ["/private/morning-visualization/", "/private/morning-visualization/icon-512.png"]) {
  const code = await status(path);
  check(code === 404 || code === 401, `${path} is ${code}`);
}
check((await status("/api/morning-visualization/audio", { headers: { range: "bytes=0-1" } })) === 401, "/api/morning-visualization/audio is 401");
for (const path of ["/private/morning-pages/", "/private/morning-pages/icon.svg", "/private/morning-pages/fonts/inter-var.woff2"]) {
  const code = await status(path);
  check(code === 404 || code === 401, `${path} is ${code}`);
}
check((await status("/api/morning-pages", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })) === 401, "POST /api/morning-pages is 401");

for (const path of ["/middleware.js", "/api/_lib/session.js", "/api/_lib/totp.js", "/tests/api.test.mjs",
  "/AGENTS.md", "/vercel.json", "/scripts/check-live.mjs", "/.vercelignore",
  "/db/morning-pages/schema.js", "/drizzle.morning-pages.config.js", "/api/_lib/morning-pages.js"]) {
  const code = await status(path);
  check(code !== 200, `${path} is not served (${code})`);
}

for (const path of ["/brush-timer/", "/brush-timer/barlow-semi-condensed-600.woff2", "/meal-prep-cook/", "/meal-prep/", "/qr-code/", "/qr-code/qrcode.min.js", "/assets/icon-192.png"]) {
  check((await status(path)) === 200, `${path} is 200`);
}

check((await login("000000", "https://evil.example")).status === 403, "cross-site login is 403");

if (checkRateLimit) {
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await login("000000")).status);
  check(codes.includes(429) && codes.slice(0, codes.indexOf(429)).every((c) => c === 401),
    `wrong codes hit the rate limit: ${codes.join(" ")}`);
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
