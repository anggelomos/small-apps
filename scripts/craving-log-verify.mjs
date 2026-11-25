// End-to-end check of the storage path from lomos-local, printing no secrets:
// runs the real function code against PostgREST (public Access path by default, --local for Kong on 127.0.0.1:8000),
// confirms the row as the owner, retries it (must be a duplicate), checks the writer can't read and others are refused,
// then deletes its own probe row. With --deployment <url> --session-env <file> it posts through a deployed function instead.
// With --bot it checks the GLC - Mental Health bot path instead (craving_log_glc JWT, source = glc-mental-health).
import { randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import { eq } from "drizzle-orm";
import { BOT_SOURCE, createCravingLog, createCravingLogBot } from "../api/_lib/craving-log.js";
import { COOKIE_NAME, signSession } from "../api/_lib/session.js";
import { connectOwner, readEnvFile } from "../db/craving-log/local.js";
import { entries } from "../db/craving-log/schema.js";

const args = process.argv.slice(2);
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const local = args.includes("--local");
const deployment = arg("--deployment");
const bot = args.includes("--bot");
if (bot && deployment) throw new Error("--bot runs the function locally; it doesn't take --deployment");
const creds = `${os.homedir()}/home-server-configs/homelab-stack/supabase/credentials`;
const stack = readEnvFile(`${creds}/../.env`);
const access = readEnvFile(`${creds}/small-apps-access.env`);
const env = {
  SESSION_SECRET: "verify",
  CRAVING_LOG_SUPABASE_URL: local ? "http://127.0.0.1:8000" : "https://api-supabase.lomos.dev",
  CRAVING_LOG_SUPABASE_APIKEY: stack.ANON_KEY,
  [bot ? "CRAVING_LOG_GLC_SUPABASE_JWT" : "CRAVING_LOG_SUPABASE_JWT"]: readEnvFile(`${creds}/craving_log_${bot ? "glc" : "writer"}-jwt.env`).SUPABASE_JWT,
  ...(bot ? { CRAVING_LOG_BOT_TOKEN: randomBytes(32).toString("hex") } : {}),
  ...(local ? {} : { CRAVING_LOG_CF_ACCESS_CLIENT_ID: access.CF_ACCESS_CLIENT_ID, CRAVING_LOG_CF_ACCESS_CLIENT_SECRET: access.CF_ACCESS_CLIENT_SECRET }),
};

const id = randomUUID();
const body = {
  id, craving: "youtube", mode: "want", outcome: "resisted", stillWanted: false, activities: ["water"],
  why: "[VERIFY] storage path check, deleted right after", before: "verify script", trigger: "verify script",
  when: new Date().toISOString(),
};

let send;
if (deployment) {
  const origin = new URL(deployment).origin;
  const cookie = signSession(readEnvFile(arg("--session-env")).SESSION_SECRET);
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  send = () => fetch(`${origin}/api/craving-log`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", cookie: `${COOKIE_NAME}=${cookie}`, ...(bypass ? { "x-vercel-protection-bypass": bypass } : {}) },
    body: JSON.stringify(body),
  });
} else if (bot) {
  const POST = createCravingLogBot({ env });
  send = (token = env.CRAVING_LOG_BOT_TOKEN) => POST(new Request("https://verify.test/api/craving-log-bot", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...body, source: "app" }), // must be ignored
  }));
} else {
  const POST = createCravingLog({ env });
  const origin = "https://verify.test";
  send = () => POST(new Request(`${origin}/api/craving-log`, {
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
  check(`function saves the entry via ${deployment ? new URL(deployment).host : env.CRAVING_LOG_SUPABASE_URL}`, first.status === 200 && firstBody.ok === true, `HTTP ${first.status}${firstBody.error ? ` ${firstBody.error} ${firstBody.status ?? ""}` : ""}`);
  const [row] = await db.select().from(entries).where(eq(entries.id, id));
  const source = bot ? BOT_SOURCE : "app";
  check(`row is in craving_log.entries as source=${source}`, row?.source === source && row.kind === "craving" && row.why === body.why && row.activities.join() === "water");
  const retry = await send();
  check("a retry is accepted as already saved", retry.status === 200 && (await retry.json()).duplicate === true);
  check("still exactly one row", (await db.select().from(entries).where(eq(entries.id, id))).length === 1);
  if (bot) check("a wrong bot token is refused", (await send("wrong")).status === 401);

  const rest = `${env.CRAVING_LOG_SUPABASE_URL}/rest/v1/entries?select=id&limit=1`;
  const cf = local ? {} : { "cf-access-client-id": access.CF_ACCESS_CLIENT_ID, "cf-access-client-secret": access.CF_ACCESS_CLIENT_SECRET };
  const profile = { "accept-profile": "craving_log" };
  const jwt = bot ? env.CRAVING_LOG_GLC_SUPABASE_JWT : env.CRAVING_LOG_SUPABASE_JWT;
  const asWriter = await fetch(rest, { headers: { ...cf, ...profile, apikey: env.CRAVING_LOG_SUPABASE_APIKEY, authorization: `Bearer ${jwt}` } });
  check(`${bot ? "glc" : "writer"} JWT can't read entries`, asWriter.status === 401 || asWriter.status === 403, `HTTP ${asWriter.status}`);
  const asAnon = await fetch(rest, { headers: { ...cf, ...profile, apikey: env.CRAVING_LOG_SUPABASE_APIKEY } });
  check("anon key alone can't read entries", asAnon.status === 401 || asAnon.status === 403, `HTTP ${asAnon.status}`);
  if (!local) {
    const noAccess = await fetch(rest, { headers: { ...profile, apikey: env.CRAVING_LOG_SUPABASE_APIKEY }, redirect: "manual" });
    check("without the Access token Cloudflare refuses", noAccess.status === 403 || (noAccess.status >= 300 && noAccess.status < 400), `HTTP ${noAccess.status}`);
  }
} finally {
  await db.delete(entries).where(eq(entries.id, id));
  await pool.end();
}
if (checks.includes(false)) process.exitCode = 1;
