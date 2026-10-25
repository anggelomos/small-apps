// End-to-end check of the storage path from lomos-local, printing no secrets:
// runs the real function code against PostgREST (public Access path by default, --local for Kong on 127.0.0.1:8000),
// confirms the row and its counts as the owner, retries it (must be a duplicate), checks the writer can't read and
// others are refused, then deletes its own probe row. With --deployment <url> --session-env <file> it posts through
// a deployed function instead. The Access token is read from credentials/small-apps-morning-pages-access.env
// (CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET), or --access-env <file>.
import { randomUUID } from "node:crypto";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createMorningPages } from "../api/_lib/morning-pages.js";
import { COOKIE_NAME, signSession } from "../api/_lib/session.js";
import { readEnvFile } from "../db/craving-log/local.js";
import { connectOwner } from "../db/morning-pages/local.js";
import { entries } from "../db/morning-pages/schema.js";

const args = process.argv.slice(2);
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const local = args.includes("--local");
const deployment = arg("--deployment");
const creds = `${os.homedir()}/home-server-configs/homelab-stack/supabase/credentials`;
const stack = readEnvFile(`${creds}/../.env`);
const access = local ? {} : readEnvFile(arg("--access-env") || `${creds}/small-apps-morning-pages-access.env`);
const env = {
  SESSION_SECRET: "verify",
  MORNING_PAGES_SUPABASE_URL: local ? "http://127.0.0.1:8000" : "https://api-supabase.lomos.dev",
  MORNING_PAGES_SUPABASE_APIKEY: stack.ANON_KEY,
  MORNING_PAGES_SUPABASE_JWT: readEnvFile(`${creds}/morning_pages_writer-jwt.env`).SUPABASE_JWT,
  ...(local ? {} : { MORNING_PAGES_CF_ACCESS_CLIENT_ID: access.CF_ACCESS_CLIENT_ID, MORNING_PAGES_CF_ACCESS_CLIENT_SECRET: access.CF_ACCESS_CLIENT_SECRET }),
};

const id = randomUUID();
const body = { id, text: "[VERIFY] storage path check, deleted right after.\nCafé ☕ con leche.", timeZone: "America/Montevideo" };

let send;
if (deployment) {
  const origin = new URL(deployment).origin;
  const cookie = signSession(readEnvFile(arg("--session-env")).SESSION_SECRET);
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  send = () => fetch(`${origin}/api/morning-pages`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", cookie: `${COOKIE_NAME}=${cookie}`, ...(bypass ? { "x-vercel-protection-bypass": bypass } : {}) },
    body: JSON.stringify(body),
  });
} else {
  const POST = createMorningPages({ env });
  const origin = "https://verify.test";
  send = () => POST(new Request(`${origin}/api/morning-pages`, {
    method: "POST",
    headers: { host: "verify.test", origin, "content-type": "application/json", cookie: `${COOKIE_NAME}=${signSession("verify")}` },
    body: JSON.stringify(body),
  }));
}

const checks = [];
const check = (name, ok, detail = "") => { checks.push(ok); console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`); };
const { db, pool } = connectOwner();
try {
  const first = await send();
  const firstBody = await first.json().catch(() => ({}));
  check(`function saves the page via ${deployment ? new URL(deployment).host : env.MORNING_PAGES_SUPABASE_URL}`, first.status === 200 && firstBody.ok === true, `HTTP ${first.status}${firstBody.error ? ` ${firstBody.error} ${firstBody.status ?? ""}` : ""}`);
  const [row] = await db.select().from(entries).where(eq(entries.id, id));
  check("row is in morning_pages.entries with Postgres-computed counts", row?.text === body.text && row.charCount === Array.from(body.text).length
    && row.wordCount === body.text.trim().split(/\s+/).length && row.timeZone === body.timeZone && row.isTest === false);
  const retry = await send();
  check("a retry is accepted as already saved", retry.status === 200 && (await retry.json()).duplicate === true);
  check("still exactly one row", (await db.select().from(entries).where(eq(entries.id, id))).length === 1);

  const rest = `${env.MORNING_PAGES_SUPABASE_URL}/rest/v1/entries?select=id&limit=1`;
  const cf = local ? {} : { "cf-access-client-id": access.CF_ACCESS_CLIENT_ID, "cf-access-client-secret": access.CF_ACCESS_CLIENT_SECRET };
  const profile = { "accept-profile": "morning_pages" };
  const asWriter = await fetch(rest, { headers: { ...cf, ...profile, apikey: env.MORNING_PAGES_SUPABASE_APIKEY, authorization: `Bearer ${env.MORNING_PAGES_SUPABASE_JWT}` } });
  check("writer JWT can't read entries", asWriter.status === 401 || asWriter.status === 403, `HTTP ${asWriter.status}`);
  const asAnon = await fetch(rest, { headers: { ...cf, ...profile, apikey: env.MORNING_PAGES_SUPABASE_APIKEY } });
  check("anon key alone can't read entries", asAnon.status === 401 || asAnon.status === 403, `HTTP ${asAnon.status}`);
  if (!local) {
    const noAccess = await fetch(rest, { headers: { ...profile, apikey: env.MORNING_PAGES_SUPABASE_APIKEY }, redirect: "manual" });
    check("without the Access token Cloudflare refuses", noAccess.status === 403 || (noAccess.status >= 300 && noAccess.status < 400), `HTTP ${noAccess.status}`);
  }
} finally {
  await db.delete(entries).where(eq(entries.id, id));
  await pool.end();
}
if (checks.includes(false)) process.exitCode = 1;
