// Viandas Tottis: data lives in a private Vercel Blob store, one folder per week ("viandas/2026-10-19/"):
//   menu.json     written by Sexto every Sunday (PUT /api/viandas-sexto)
//   choices.json  written by the app when the user presses Listo (POST /api/viandas), then Sexto gets a webhook
//   order.json    written by Sexto as the order moves along (cart -> awaiting_payment -> confirmed)
import { createHash, timingSafeEqual } from "node:crypto";
import { sameOrigin, sessionFromRequest } from "./session.js";
import { ADDRESSES, isClosed, plan } from "../../private/viandas/logic.js";

const ROOT = "viandas/";
const HISTORY_WEEKS = 26;
const WEBHOOK_TIMEOUT_MS = 8000;
// How the Listo webhook carries VIANDAS_WEBHOOK_KEY. Match whatever the Grok Bot routine panel shows.
const WEBHOOK_KEY_HEADER = "authorization";
const webhookKeyValue = (key) => `Bearer ${key}`;
const ORDER_STATUSES = ["cart", "awaiting_payment", "confirmed"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const blobStore = {
  async list() {
    const { list } = await import("@vercel/blob");
    const paths = [];
    let cursor;
    do {
      const page = await list({ prefix: ROOT, cursor });
      paths.push(...page.blobs.map((b) => b.pathname.slice(ROOT.length)));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return paths;
  },
  async read(path) {
    const { get } = await import("@vercel/blob");
    const res = await get(ROOT + path, { access: "private", useCache: false });
    return res && res.statusCode === 200 ? JSON.parse(await new Response(res.stream).text()) : null;
  },
  async write(path, data) {
    const { put } = await import("@vercel/blob");
    await put(ROOT + path, JSON.stringify(data), {
      access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/json",
    });
  },
  async remove(path) {
    const { del } = await import("@vercel/blob");
    await del(ROOT + path);
  },
};

const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "private, no-store" } });
const empty = (status) => new Response(status === 404 ? "Not found" : null, {
  status, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
});

export const todayInMontevideo = (nowMs) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Montevideo" }).format(new Date(nowMs));

function sameSecret(given, expected) {
  if (!expected || typeof given !== "string") return false;
  const hash = (s) => createHash("sha256").update(s).digest();
  return timingSafeEqual(hash(given), hash(expected));
}

const bearer = (request) => (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

// Week folders that have a given file, newest first.
function weeksWith(paths, file) {
  return paths
    .map((p) => p.split("/"))
    .filter(([week, name]) => DATE.test(week) && name === file)
    .map(([week]) => week)
    .sort()
    .reverse();
}

export function validateMenu(menu) {
  if (!menu || typeof menu !== "object") return "menu must be an object";
  if (!DATE.test(menu.week || "")) return "week must be YYYY-MM-DD";
  if (!Array.isArray(menu.days) || !menu.days.length) return "days must be a non-empty array";
  for (const day of menu.days) {
    if (!DATE.test(day.date || "")) return "each day needs a YYYY-MM-DD date";
    if (Number.isNaN(Date.parse(day.cutoff))) return `${day.date}: cutoff must be an ISO date-time`;
    if (!Array.isArray(day.dishes) || !day.dishes.length) return `${day.date}: dishes must be a non-empty array`;
    const ids = new Set();
    for (const dish of day.dishes) {
      if (typeof dish.id !== "string" || typeof dish.name !== "string" || !dish.id || !dish.name) return `${day.date}: each dish needs an id and a name`;
      if (ids.has(dish.id)) return `${day.date}: duplicate dish id ${dish.id}`;
      ids.add(dish.id);
    }
    if (day.suggested != null && !ids.has(day.suggested)) return `${day.date}: suggested must be one of the dish ids`;
  }
  if (!Number.isInteger(menu.cupos?.available) || menu.cupos.available < 0) return "cupos.available must be a whole number";
  if (!Array.isArray(menu.cuponeras) || menu.cuponeras.some((c) => !Number.isInteger(c.size) || !Number.isFinite(c.price))) {
    return "cuponeras must be [{ size, price }]";
  }
  return null;
}

export function createViandas({ store = blobStore, env = process.env, now = () => Date.now(), fetchImpl = fetch } = {}) {
  // Self-contained, so Sexto can act on it without a second call.
  function webhookPayload(menu, choices, resend) {
    const days = menu.days.map(({ date }) => {
      const pick = choices.days[date];
      return pick
        ? { date, skipped: false, dish: { id: pick.dishId, name: pick.dish }, address: pick.address, addressLabel: pick.addressLabel }
        : { date, skipped: true };
    });
    return { event: "viandas.listo", week: choices.week, sentAt: choices.sentAt, resend, days, plan: choices.plan };
  }

  async function notifySexto(payload) {
    if (!env.VIANDAS_WEBHOOK_URL || !env.VIANDAS_WEBHOOK_KEY) return false;
    try {
      const res = await fetchImpl(env.VIANDAS_WEBHOOK_URL, {
        method: "POST",
        headers: { "content-type": "application/json", [WEBHOOK_KEY_HEADER]: webhookKeyValue(env.VIANDAS_WEBHOOK_KEY) },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  // GET /api/viandas -> { today, menu, choices, order, history } for the logged-in page.
  async function appGet(request) {
    if (!sessionFromRequest(request, env.SESSION_SECRET)) return empty(404);
    const today = todayInMontevideo(now());
    const paths = await store.list();

    let menu = null;
    for (const week of weeksWith(paths, "menu.json")) {
      const candidate = await store.read(`${week}/menu.json`);
      if (candidate?.days.some((d) => d.date >= today)) menu = candidate;
      break; // only the newest menu counts; an old one means the new menu isn't up yet
    }
    const [choices, order] = menu
      ? await Promise.all([store.read(`${menu.week}/choices.json`), store.read(`${menu.week}/order.json`)])
      : [null, null];

    const past = weeksWith(paths, "choices.json").filter((w) => w !== menu?.week).slice(0, HISTORY_WEEKS);
    const history = await Promise.all(past.map(async (week) => {
      const [c, o] = await Promise.all([store.read(`${week}/choices.json`), store.read(`${week}/order.json`)]);
      return { week, days: c?.days || {}, plan: c?.plan || null, order: o };
    }));

    return json({ today, now: new Date(now()).toISOString(), menu, choices, order, history });
  }

  // POST /api/viandas {week, days: {date: {dishId, address} | null}} -> saves choices.json and pings Sexto.
  async function appPost(request) {
    if (!sessionFromRequest(request, env.SESSION_SECRET)) return empty(404);
    if (!sameOrigin(request)) return empty(403);
    const body = await readBody(request);
    if (!body || !DATE.test(body.week || "") || typeof body.days !== "object" || !body.days) return json({ error: "bad request" }, 400);

    const [menu, prev, order] = await Promise.all([
      store.read(`${body.week}/menu.json`),
      store.read(`${body.week}/choices.json`),
      store.read(`${body.week}/order.json`),
    ]);
    if (!menu) return json({ error: "no menu for that week" }, 404);
    if (order?.status === "confirmed") return json({ error: "the order is already confirmed" }, 409);

    const t = now();
    const days = {};
    for (const day of menu.days) {
      if (isClosed(day, t)) {
        days[day.date] = prev?.days?.[day.date] ?? null; // closed days can't change anymore
        continue;
      }
      const pick = body.days[day.date];
      if (pick == null) {
        days[day.date] = null;
        continue;
      }
      const dish = day.dishes.find((d) => d.id === pick.dishId);
      if (!dish || !Object.hasOwn(ADDRESSES, pick.address)) return json({ error: `invalid pick for ${day.date}` }, 400);
      days[day.date] = { dishId: dish.id, dish: dish.name, address: pick.address, addressLabel: ADDRESSES[pick.address] };
    }

    const count = Object.values(days).filter(Boolean).length;
    if (!count) return json({ error: "pick at least one day" }, 400);
    const choices = { week: menu.week, sentAt: new Date(t).toISOString(), days, plan: plan(menu, count) };
    await store.write(`${menu.week}/choices.json`, choices);
    if (order) await store.remove(`${menu.week}/order.json`); // the old cart/amount no longer matches
    const notified = await notifySexto(webhookPayload(menu, choices, !!prev));
    return json({ choices, notified });
  }

  // Sexto only. Bearer VIANDAS_SEXTO_TOKEN, otherwise the endpoint doesn't exist.
  const sextoAuthorized = (request) => sameSecret(bearer(request), env.VIANDAS_SEXTO_TOKEN);

  // GET /api/viandas-sexto?week=YYYY-MM-DD -> { menu, choices, order } (e.g. to check at 16:00 whether Listo was pressed).
  async function sextoGet(request) {
    if (!sextoAuthorized(request)) return empty(404);
    const week = new URL(request.url).searchParams.get("week") || "";
    if (!DATE.test(week)) return json({ error: "week must be YYYY-MM-DD" }, 400);
    const [menu, choices, order] = await Promise.all(["menu", "choices", "order"].map((f) => store.read(`${week}/${f}.json`)));
    return json({ menu, choices, order });
  }

  // PUT /api/viandas-sexto { menu } or { order: { week, status, total?, note? } }.
  async function sextoPut(request) {
    if (!sextoAuthorized(request)) return empty(404);
    const body = await readBody(request);
    if (body?.menu) {
      const error = validateMenu(body.menu);
      if (error) return json({ error }, 400);
      const menu = { ...body.menu, updatedAt: new Date(now()).toISOString() };
      await store.write(`${menu.week}/menu.json`, menu);
      return json({ ok: true, week: menu.week });
    }
    if (body?.order) {
      const { week, status, total, note } = body.order;
      if (!DATE.test(week || "") || !ORDER_STATUSES.includes(status)) return json({ error: `order needs week and status (${ORDER_STATUSES.join(", ")})` }, 400);
      if (total != null && !Number.isFinite(total)) return json({ error: "total must be a number" }, 400);
      if (!(await store.read(`${week}/choices.json`))) return json({ error: "no choices for that week" }, 404);
      const order = { week, status, total: total ?? null, note: typeof note === "string" ? note : null, updatedAt: new Date(now()).toISOString() };
      await store.write(`${week}/order.json`, order);
      return json({ ok: true });
    }
    return json({ error: "send { menu } or { order }" }, 400);
  }

  return { appGet, appPost, sextoGet, sextoPut };
}
