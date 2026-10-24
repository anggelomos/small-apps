// Craving Log: each finished flow becomes one row in LogsDB (Notion), the same shape as the RainWall rows.
// The phone sends the raw answers; the row (Log, Type, Date, Tags, page body) is built here so the format lives in one place.
import { sameOrigin, sessionFromRequest } from "./session.js";

export const DATA_SOURCE_ID = "1da41ab9-8366-8093-8c25-000bd99f57d6"; // 📋 LogsDB
const NOTION_PAGES_URL = "https://api.notion.com/v1/pages";
const NOTION_VERSION = "2025-09-03";
const NOTION_TIMEOUT_MS = 10000;
const TIME_ZONE = "America/Montevideo";
const TYPE = "craving-log";
const MIN_WHY = 20;
const MAX_TEXT = 2000; // Notion's limit for one rich-text run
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
  "do-nothing": "Do nothing (few min)",
  walk: "Go for a walk",
  water: "Drink water",
  "cold-water": "Cold water hands",
  exercise: "Squats / push-ups",
};

const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "private, no-store" } });

const text = (value) => (typeof value === "string" ? value.trim() : "");

// Returns { entry } with cleaned values, or { error }.
export function validateEntry(body, nowMs = Date.now()) {
  if (!body || typeof body !== "object") return { error: "body must be an object" };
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

  const entry = { craving: body.craving, why, before, trigger, when };
  if (body.mode === "already") {
    if (body.outcome !== "already-did-it") return { error: "outcome must be already-did-it" };
    return { entry: { ...entry, mode: "already", outcome: "already-did-it" } };
  }
  if (body.mode !== "want") return { error: "mode must be already or want" };
  const activities = Array.isArray(body.activities) ? body.activities : [];
  if (!activities.length || activities.some((a) => !Object.hasOwn(ACTIVITIES, a)) || new Set(activities).size !== activities.length) {
    return { error: "activities must be one or more known, distinct activities" };
  }
  if (typeof body.stillWanted !== "boolean") return { error: "stillWanted must be true or false" };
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
    lines.push(`Activities: ${entry.activities.map((a) => `☑ ${ACTIVITIES[a]}`).join(", ")}`);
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

export function createCravingLog({ env = process.env, now = () => Date.now(), fetchImpl = fetch } = {}) {
  // POST /api/craving-log {craving, mode, why, before, trigger, when, activities?, stillWanted?, outcome} -> { ok, url }.
  // 400 means the entry can never be written as is; anything else (401, 5xx, offline) is worth retrying later.
  return async function POST(request) {
    if (!sessionFromRequest(request, env.SESSION_SECRET)) return new Response(null, { status: 401, headers: { "cache-control": "no-store" } });
    if (!sameOrigin(request)) return json({ error: "cross-site request" }, 403);
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "body must be JSON" }, 400);
    }
    const { entry, error } = validateEntry(body, now());
    if (error) return json({ error }, 400);
    if (!env.NOTION_TOKEN) return json({ error: "NOTION_TOKEN is not set" }, 503);

    let res;
    try {
      res = await fetchImpl(NOTION_PAGES_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.NOTION_TOKEN}`,
          "content-type": "application/json",
          "notion-version": NOTION_VERSION,
        },
        body: JSON.stringify(notionPage(entry)),
        signal: AbortSignal.timeout(NOTION_TIMEOUT_MS),
      });
    } catch {
      return json({ error: "Notion didn't answer" }, 502);
    }
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}));
      return json({ error: "Notion rejected the row", status: res.status, code: detail.code || null }, 502);
    }
    const page = await res.json().catch(() => ({}));
    return json({ ok: true, url: page.url || null });
  };
}
