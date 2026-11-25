// Craving Log: each finished flow becomes one row in craving_log.entries (self-hosted Supabase Postgres, see db/craving-log/).
// The functions insert through PostgREST (Cloudflare Access service token + Kong anon apikey + a JWT for an
// insert-only role: craving_log_writer for the app, craving_log_glc for the GLC - Mental Health bot). The LogsDB (Notion) page builder below is kept for imports and rollback.
import { bearer, sameSecret } from "./bearer.js";
import { sameOrigin, sessionFromRequest } from "./session.js";

export const DATA_SOURCE_ID = "1da41ab9-8366-8093-8c25-000bd99f57d6"; // 📋 LogsDB
const DB_SCHEMA = "craving_log";
const DB_TIMEOUT_MS = 10000;
const TIME_ZONE = "America/Montevideo";
const TYPE = "craving-log";
const MIN_WHY = 20;
const MAX_TEXT = 2000; // Notion's limit for one rich-text run, kept so every entry can still go back to LogsDB
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOG_WHY_MAX = 80;
const FUTURE_SLACK_MS = 5 * 60 * 1000; // phone clocks drift a little

export const CRAVINGS = {
  "junk-food": "Junk food",
  porn: "Porn",
  "video-games": "Video games",
  "social-media": "Social media",
  youtube: "YouTube",
};

export const ACTIVITIES = {
  "brush-teeth": "Brush teeth",
  "look-at-wall": "Look at the wall/roof",
  walk: "Go for a walk",
  water: "Drink water",
  "cold-water": "Cold water hands",
  exercise: "Squats / push-ups",
  "do-nothing": "Do nothing",
};

const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "private, no-store" } });

const text = (value) => (typeof value === "string" ? value.trim() : "");

// Returns { entry } with cleaned values, or { error }.
export function validateEntry(body, nowMs = Date.now()) {
  if (!body || typeof body !== "object") return { error: "body must be an object" };
  if (typeof body.id !== "string" || !UUID.test(body.id)) return { error: "id must be a UUID" };
  const why = text(body.why);
  const before = text(body.before);
  const trigger = text(body.trigger);
  if (!Object.hasOwn(CRAVINGS, body.craving)) return { error: "unknown craving" };
  if (why.length < MIN_WHY) return { error: `why needs at least ${MIN_WHY} characters` };
  if (!before || !trigger) return { error: "before and trigger are required" };
  if ([why, before, trigger].some((t) => t.length > MAX_TEXT)) return { error: `answers are limited to ${MAX_TEXT} characters` };
  const when = Date.parse(body.when);
  if (Number.isNaN(when)) return { error: "when must be an ISO date-time" };
  if (when > nowMs + FUTURE_SLACK_MS) return { error: "when can't be in the future" };

  const entry = { id: body.id.toLowerCase(), craving: body.craving, why, before, trigger, when };
  if (body.mode === "already") {
    if (body.outcome !== "already-did-it") return { error: "outcome must be already-did-it" };
    return { entry: { ...entry, mode: "already", outcome: "already-did-it" } };
  }
  if (body.mode !== "want") return { error: "mode must be already or want" };
  const activities = Array.isArray(body.activities) ? body.activities : [];
  if (activities.some((a) => !Object.hasOwn(ACTIVITIES, a)) || new Set(activities).size !== activities.length) {
    return { error: "activities must be known, distinct activities" };
  }
  if (typeof body.stillWanted !== "boolean") return { error: "stillWanted must be true or false" };
  // Only a resisted entry (the "Log craving" shortcut on Try something first) may skip the activities.
  if (!activities.length && body.stillWanted) return { error: "activities must be one or more known, distinct activities" };
  const outcome = body.stillWanted ? "did-it-anyway" : "resisted";
  if (body.outcome !== outcome) return { error: `outcome must be ${outcome}` };
  return { entry: { ...entry, mode: "want", activities, stillWanted: body.stillWanted, outcome } };
}

// Wall-clock parts in Montevideo, e.g. { date: "2026-10-19", time: "22:00", offset: "-03:00" }.
export function montevideo(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  const time = `${p.hour}:${p.minute}`;
  const minuteMs = Math.floor(ms / 60000) * 60000;
  const offsetMin = Math.round((Date.parse(`${date}T${time}:00Z`) - minuteMs) / 60000);
  const abs = Math.abs(offsetMin);
  const offset = `${offsetMin < 0 ? "-" : "+"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  return { date, time, offset };
}

export function logLine(entry) {
  const why = entry.why.replace(/\s+/g, " ");
  const short = why.length > LOG_WHY_MAX ? why.slice(0, LOG_WHY_MAX - 1).trimEnd() + "…" : why;
  return `${CRAVINGS[entry.craving]} - ${short} - ${entry.outcome}`;
}

export function bodyLines(entry) {
  const { date, time } = montevideo(entry.when);
  const lines = [
    `Craving: ${CRAVINGS[entry.craving]}`,
    `When: ${date} ${time}`,
    `Why: ${entry.why}`,
    `Before: ${entry.before}`,
    `Trigger: ${entry.trigger}`,
  ];
  if (entry.mode === "want") {
    lines.push(`Activities: ${entry.activities.map((a) => `☑ ${ACTIVITIES[a]}`).join(", ") || "none"}`);
    lines.push(`Still wanted it: ${entry.stillWanted ? "Yes" : "No"}`);
  }
  lines.push(`Outcome: ${entry.outcome}`);
  return lines;
}

const richText = (content) => [{ type: "text", text: { content } }];

// The POST /v1/pages body for one LogsDB row.
export function notionPage(entry) {
  const { date, time, offset } = montevideo(entry.when);
  return {
    parent: { type: "data_source_id", data_source_id: DATA_SOURCE_ID },
    properties: {
      Blank: { title: [] },
      Log: { rich_text: richText(logLine(entry)) },
      Type: { select: { name: TYPE } },
      Date: { date: { start: `${date}T${time}:00${offset}` } },
      Tags: { multi_select: [{ name: entry.craving }, { name: entry.outcome }] },
    },
    children: bodyLines(entry).map((line) => ({
      object: "block", type: "bulleted_list_item", bulleted_list_item: { rich_text: richText(line) },
    })),
  };
}

// The craving_log.entries row for one entry; the columns craving_log_writer may insert.
export function dbRow(entry) {
  return {
    id: entry.id,
    craving: entry.craving,
    mode: entry.mode,
    outcome: entry.outcome,
    why: entry.why,
    before: entry.before,
    trigger: entry.trigger,
    activities: entry.mode === "want" ? entry.activities : [],
    still_wanted: entry.mode === "want" ? entry.stillWanted : null,
    happened_at: new Date(entry.when).toISOString(),
  };
}

const DB_ENV = ["CRAVING_LOG_SUPABASE_URL", "CRAVING_LOG_SUPABASE_APIKEY"];
export const BOT_SOURCE = "glc-mental-health";

async function readJson(request) {
  try {
    return { body: await request.json() };
  } catch {
    return { error: json({ error: "body must be JSON" }, 400) };
  }
}

// Inserts one row through PostgREST as the API role the JWT in env[jwtVar] names -> the endpoint's response.
// 400 means the entry can never be written as is; anything else (401, 5xx, offline) is worth retrying later.
// The caller's id is the primary key, so a retry of an entry that already landed is a duplicate and counts as saved.
async function insertRow(row, jwtVar, { env, fetchImpl }) {
  const missing = [...DB_ENV, jwtVar].filter((name) => !env[name]);
  if (missing.length) return json({ error: `${missing.join(", ")} not set` }, 503);

  const headers = {
    apikey: env.CRAVING_LOG_SUPABASE_APIKEY,
    authorization: `Bearer ${env[jwtVar]}`,
    "content-type": "application/json",
    "content-profile": DB_SCHEMA,
    prefer: "return=minimal",
  };
  if (env.CRAVING_LOG_CF_ACCESS_CLIENT_ID) {
    headers["cf-access-client-id"] = env.CRAVING_LOG_CF_ACCESS_CLIENT_ID;
    headers["cf-access-client-secret"] = env.CRAVING_LOG_CF_ACCESS_CLIENT_SECRET || "";
  }
  let res;
  try {
    res = await fetchImpl(`${env.CRAVING_LOG_SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/entries`, {
      method: "POST",
      headers,
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(DB_TIMEOUT_MS),
      redirect: "manual", // an Access login redirect is a failure, not something to follow
    });
  } catch {
    return json({ error: "the database didn't answer" }, 502);
  }
  if (res.ok) return json({ ok: true, id: row.id });
  const detail = await res.json().catch(() => ({}));
  if (res.status === 409 && detail.code === "23505") return json({ ok: true, id: row.id, duplicate: true });
  return json({ error: "the database rejected the entry", status: res.status, code: detail.code || null }, 502);
}

export function createCravingLog({ env = process.env, now = () => Date.now(), fetchImpl = fetch } = {}) {
  // POST /api/craving-log {id, craving, mode, why, before, trigger, when, activities?, stillWanted?, outcome} -> { ok }.
  // Writes as craving_log_writer (source = app).
  return async function POST(request) {
    if (!sessionFromRequest(request, env.SESSION_SECRET)) return new Response(null, { status: 401, headers: { "cache-control": "no-store" } });
    if (!sameOrigin(request)) return json({ error: "cross-site request" }, 403);
    const { body, error: badJson } = await readJson(request);
    if (badJson) return badJson;
    const { entry, error } = validateEntry(body, now());
    if (error) return json({ error }, 400);
    return insertRow(dbRow(entry), "CRAVING_LOG_SUPABASE_JWT", { env, fetchImpl });
  };
}

export function createCravingLogBot({ env = process.env, now = () => Date.now(), fetchImpl = fetch } = {}) {
  // POST /api/craving-log-bot, Bearer CRAVING_LOG_BOT_TOKEN, same body and responses as /api/craving-log.
  // Writes as craving_log_glc; source is always glc-mental-health, whatever the body says.
  return async function POST(request) {
    if (!env.CRAVING_LOG_BOT_TOKEN) return json({ error: "CRAVING_LOG_BOT_TOKEN not set" }, 503);
    if (!sameSecret(bearer(request), env.CRAVING_LOG_BOT_TOKEN)) {
      return new Response(null, { status: 401, headers: { "cache-control": "no-store", "www-authenticate": "Bearer" } });
    }
    const { body, error: badJson } = await readJson(request);
    if (badJson) return badJson;
    const { entry, error } = validateEntry(body, now());
    if (error) return json({ error }, 400);
    return insertRow({ ...dbRow(entry), source: BOT_SOURCE }, "CRAVING_LOG_GLC_SUPABASE_JWT", { env, fetchImpl });
  };
}
