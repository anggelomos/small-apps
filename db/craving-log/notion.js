// Moving entries between LogsDB (Notion) and craving_log.entries: the one-off import and the rollback replay.
import { ACTIVITIES, DATA_SOURCE_ID, validateEntry } from "../../api/_lib/craving-log.js";

const NOTION = "https://api.notion.com/v1";
const NOTION_VERSION = "2025-09-03";
const ACTIVITY_IDS = {
  ...Object.fromEntries(Object.entries(ACTIVITIES).map(([id, label]) => [label, id])),
  "Do nothing (few min)": "do-nothing", // the label before 2026-11-23
};

const plain = (rt) => (rt ?? []).map((t) => t.plain_text).join("");
const headers = (token) => ({ authorization: `Bearer ${token}`, "notion-version": NOTION_VERSION, "content-type": "application/json" });

async function notion(token, path, init = {}) {
  const res = await fetch(`${NOTION}${path}`, { ...init, headers: headers(token), signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`notion ${path} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

/** Every live `craving-log` page in LogsDB, with its body blocks. Read-only. */
export async function exportCravingPages(token) {
  const pages = [];
  let cursor;
  do {
    const body = await notion(token, `/data_sources/${DATA_SOURCE_ID}/query`, {
      method: "POST",
      body: JSON.stringify({ page_size: 100, filter: { property: "Type", select: { equals: "craving-log" } }, ...(cursor ? { start_cursor: cursor } : {}) }),
    });
    pages.push(...body.results);
    cursor = body.has_more ? body.next_cursor : null;
  } while (cursor);
  for (const page of pages) {
    const body = await notion(token, `/blocks/${page.id}/children?page_size=100`);
    if (body.has_more) throw new Error(`page ${page.id} has more than 100 blocks`);
    page.children = body.results;
  }
  return pages;
}

/** The validated entry a LogsDB craving page was made from (the inverse of notionPage). Throws if it doesn't parse. */
export function entryFromNotionPage(page) {
  const fields = {};
  for (const block of page.children ?? []) {
    const line = plain(block[block.type]?.rich_text);
    const at = line.indexOf(": ");
    if (at > 0) fields[line.slice(0, at)] = line.slice(at + 2);
  }
  const [craving, outcome] = (page.properties.Tags?.multi_select ?? []).map((t) => t.name);
  const mode = outcome === "already-did-it" ? "already" : "want";
  const body = {
    id: page.id, craving, mode, outcome, why: fields.Why, before: fields.Before, trigger: fields.Trigger,
    when: page.properties.Date?.date?.start,
  };
  if (mode === "want") {
    body.activities = (fields.Activities === "none" ? "" : fields.Activities ?? "").split(", ").filter(Boolean).map((a) => ACTIVITY_IDS[a.replace(/^☑ /, "")] ?? a);
    body.stillWanted = fields["Still wanted it"] === "Yes" ? true : fields["Still wanted it"] === "No" ? false : undefined;
  }
  const { entry, error } = validateEntry(body, Infinity);
  if (error) throw new Error(`LogsDB page ${page.id}: ${error}`);
  return { entry, isTest: plain(page.properties.Log?.rich_text).startsWith("[TEST]") };
}

/** Creates one LogsDB page; returns its id. */
export async function createNotionPage(token, page) {
  return (await notion(token, "/pages", { method: "POST", body: JSON.stringify(page) })).id;
}
