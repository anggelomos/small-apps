// Morning Pages: each sent page becomes one row in morning_pages.entries (self-hosted Supabase Postgres, see db/morning-pages/).
// The function inserts through PostgREST (Cloudflare Access service token + Kong anon apikey + a JWT for the
// insert-only morning_pages_writer role). Postgres computes char_count and word_count.
import { sameOrigin, sessionFromRequest } from "./session.js";

const DB_SCHEMA = "morning_pages";
const DB_TIMEOUT_MS = 10000;
export const MAX_CHARS = 50000; // mirrors MAX_CHARS in db/morning-pages/schema.js
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZONE = /^[A-Za-z0-9_+/-]{1,64}$/; // same shape the table's check allows

const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "private, no-store" } });

function knownZone(zone) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// Returns { entry } with the row to insert, or { error }. The text is stored exactly as written.
export function validateEntry(body) {
  if (!body || typeof body !== "object") return { error: "body must be an object" };
  if (typeof body.id !== "string" || !UUID.test(body.id)) return { error: "id must be a UUID" };
  if (typeof body.text !== "string" || !/\S/.test(body.text)) return { error: "text is required" };
  if (Array.from(body.text).length > MAX_CHARS) return { error: `text is limited to ${MAX_CHARS} characters` };
  if (typeof body.timeZone !== "string" || !ZONE.test(body.timeZone) || !knownZone(body.timeZone)) return { error: "timeZone must be an IANA time zone" };
  return { entry: { id: body.id.toLowerCase(), text: body.text, time_zone: body.timeZone } };
}

const DB_ENV = ["MORNING_PAGES_SUPABASE_URL", "MORNING_PAGES_SUPABASE_APIKEY", "MORNING_PAGES_SUPABASE_JWT"];

export function createMorningPages({ env = process.env, fetchImpl = fetch } = {}) {
  // POST /api/morning-pages {id, text, timeZone} -> { ok }.
  // 400 means the page can never be saved as is; anything else (401, 5xx, offline) is worth retrying.
  // The page's id is the primary key, so a retry of a page that already landed is a duplicate and counts as saved.
  return async function POST(request) {
    if (!sessionFromRequest(request, env.SESSION_SECRET)) return new Response(null, { status: 401, headers: { "cache-control": "no-store" } });
    if (!sameOrigin(request)) return json({ error: "cross-site request" }, 403);
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "body must be JSON" }, 400);
    }
    const { entry, error } = validateEntry(body);
    if (error) return json({ error }, 400);
    const missing = DB_ENV.filter((name) => !env[name]);
    if (missing.length) return json({ error: `${missing.join(", ")} not set` }, 503);

    const headers = {
      apikey: env.MORNING_PAGES_SUPABASE_APIKEY,
      authorization: `Bearer ${env.MORNING_PAGES_SUPABASE_JWT}`,
      "content-type": "application/json",
      "content-profile": DB_SCHEMA,
      prefer: "return=minimal",
    };
    if (env.MORNING_PAGES_CF_ACCESS_CLIENT_ID) {
      headers["cf-access-client-id"] = env.MORNING_PAGES_CF_ACCESS_CLIENT_ID;
      headers["cf-access-client-secret"] = env.MORNING_PAGES_CF_ACCESS_CLIENT_SECRET || "";
    }
    let res;
    try {
      res = await fetchImpl(`${env.MORNING_PAGES_SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/entries`, {
        method: "POST",
        headers,
        body: JSON.stringify(entry),
        signal: AbortSignal.timeout(DB_TIMEOUT_MS),
        redirect: "manual", // an Access login redirect is a failure, not something to follow
      });
    } catch {
      return json({ error: "the database didn't answer" }, 502);
    }
    if (res.ok) return json({ ok: true, id: entry.id });
    const detail = await res.json().catch(() => ({}));
    if (res.status === 409 && detail.code === "23505") return json({ ok: true, id: entry.id, duplicate: true });
    return json({ error: "the database rejected the entry", status: res.status, code: detail.code || null }, 502);
  };
}
