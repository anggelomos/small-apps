import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createViandas, todayInMontevideo, validateMenu } from "../api/_lib/viandas.js";
import { counts, plan, preselect } from "../private/viandas/logic.js";
import { COOKIE_NAME, signSession } from "../api/_lib/session.js";

const SESSION_SECRET = "test-session-secret";
const TOKEN = "sexto-token";
const ORIGIN = "https://site.test";
const MENU = JSON.parse(readFileSync(new URL("./fixtures/viandas-menu.json", import.meta.url)));
const SUN_11 = Date.parse("2026-10-18T11:00:00-03:00");
const MON_10 = Date.parse("2026-10-19T10:00:00-03:00"); // Monday's cutoff (Sun 22:00) has passed

function memoryStore(files = {}) {
  const data = new Map(Object.entries(files).map(([k, v]) => [k, structuredClone(v)]));
  return {
    data,
    list: async () => [...data.keys()],
    read: async (path) => (data.has(path) ? structuredClone(data.get(path)) : null),
    write: async (path, value) => void data.set(path, structuredClone(value)),
    remove: async (path) => void data.delete(path),
  };
}

function setup({ files = { "2026-10-19/menu.json": MENU }, now = SUN_11, webhook = "https://sexto.test/hook", hookStatus = 200 } = {}) {
  const store = memoryStore(files);
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    if (hookStatus === "throw") throw new Error("down");
    return new Response(null, { status: hookStatus });
  };
  const env = { SESSION_SECRET, VIANDAS_SEXTO_TOKEN: TOKEN, VIANDAS_WEBHOOK_URL: webhook, VIANDAS_WEBHOOK_KEY: "hook-key" };
  return { store, calls, api: createViandas({ store, env, now: () => now, fetchImpl }) };
}

const cookie = () => ({ cookie: `${COOKIE_NAME}=${signSession(SESSION_SECRET)}` });
const appGet = (headers = cookie()) => new Request(`${ORIGIN}/api/viandas`, { headers: { host: "site.test", ...headers } });
const appPost = (body, { headers = cookie(), origin = ORIGIN } = {}) => new Request(`${ORIGIN}/api/viandas`, {
  method: "POST", headers: { host: "site.test", origin, "content-type": "application/json", ...headers }, body: JSON.stringify(body),
});
const sexto = (method, body, { token = TOKEN, query = "" } = {}) => new Request(`${ORIGIN}/api/viandas-sexto${query}`, {
  method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body && JSON.stringify(body),
});
const allDays = (address = "casa") => Object.fromEntries(MENU.days.map((d) => [d.date, { dishId: d.dishes[0].id, address }]));

test("plan: cupos first, then the smallest cuponera that covers the rest", () => {
  assert.deepEqual(plan(MENU, 3), { count: 3, have: 4, used: 3, rest: 0, buy: null, pay: 0, left: 1 });
  const seven = plan(MENU, 7);
  assert.equal(seven.used, 4);
  assert.deepEqual(seven.buy, { size: 5, price: 1800 });
  assert.equal(seven.pay, 1800);
  assert.equal(seven.left, 2);
  const noCupos = plan({ ...MENU, cupos: { available: 0 } }, 7);
  assert.deepEqual(noCupos.buy, { size: 10, price: 3500 });
  assert.equal(noCupos.left, 3);
  assert.equal(plan({ ...MENU, cupos: { available: 0 }, cuponeras: [] }, 2).pay, 760);
});

test("preselect: most-picked dish wins, otherwise Sexto's suggestion", () => {
  const monday = MENU.days[0];
  assert.deepEqual(preselect(monday, {}), { id: monday.suggested, why: "sexto" });
  const history = [{ days: { "2026-10-12": { dish: monday.dishes[0].name } } }, { days: { "2026-10-05": { dish: monday.dishes[0].name }, x: null } }];
  assert.deepEqual(counts(history), { [monday.dishes[0].name]: 2 });
  assert.deepEqual(preselect(monday, counts(history)), { id: monday.dishes[0].id, why: "fav" });
});

test("menu validation catches the usual mistakes", () => {
  assert.equal(validateMenu(MENU), null);
  assert.match(validateMenu({ ...MENU, week: "19/10" }), /week/);
  assert.match(validateMenu({ ...MENU, days: [{ ...MENU.days[0], suggested: "nope" }] }), /suggested/);
  assert.match(validateMenu({ ...MENU, cupos: {} }), /cupos/);
});

test("Montevideo date for the week lookup", () => {
  assert.equal(todayInMontevideo(Date.parse("2026-10-19T01:30:00Z")), "2026-10-18");
});

test("app endpoints don't exist without a session", async () => {
  const { api } = setup();
  for (const headers of [{}, { cookie: `${COOKIE_NAME}=garbage` }]) {
    assert.equal((await api.appGet(appGet(headers))).status, 404);
    assert.equal((await api.appPost(appPost({ week: MENU.week, days: allDays() }, { headers }))).status, 404);
  }
});

test("GET returns the newest menu, and nothing once that week is over", async () => {
  const { api } = setup();
  const body = await (await api.appGet(appGet())).json();
  assert.equal(body.menu.week, "2026-10-19");
  assert.equal(body.choices, null);
  assert.deepEqual(body.history, []);

  const later = setup({ now: Date.parse("2026-10-26T10:00:00-03:00") });
  assert.equal((await (await later.api.appGet(appGet())).json()).menu, null);
});

test("Listo saves choices with names and addresses, plans cupos, and pings Sexto", async () => {
  const { api, store, calls } = setup();
  const days = allDays();
  days["2026-10-20"] = null;
  days["2026-10-21"].address = "oficina";
  const res = await api.appPost(appPost({ week: MENU.week, days }));
  assert.equal(res.status, 200);
  const { choices, notified } = await res.json();
  assert.equal(notified, true);
  assert.equal(choices.plan.count, 6);
  assert.deepEqual(choices.days["2026-10-21"], { dishId: "mie-1", dish: MENU.days[2].dishes[0].name, address: "oficina", addressLabel: "Oficina" });
  assert.equal(choices.days["2026-10-20"], null);
  assert.deepEqual(store.data.get("2026-10-19/choices.json"), choices);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://sexto.test/hook");
  assert.equal(calls[0].init.headers.authorization, "Bearer hook-key");
  const hook = calls[0].body;
  assert.equal(hook.event, "viandas.listo");
  assert.equal(hook.week, "2026-10-19");
  assert.equal(hook.resend, false);
  assert.equal(hook.plan.count, 6);
  assert.equal(hook.days.length, 7);
  assert.deepEqual(hook.days[1], { date: "2026-10-20", skipped: true });
  assert.deepEqual(hook.days[2], { date: "2026-10-21", skipped: false, dish: { id: "mie-1", name: MENU.days[2].dishes[0].name }, address: "oficina", addressLabel: "Oficina" });

  await api.appPost(appPost({ week: MENU.week, days: allDays() }));
  assert.equal(calls[1].body.resend, true);
});

test("Listo rejects cross-site posts, bad picks, and empty weeks", async () => {
  const { api, store } = setup();
  assert.equal((await api.appPost(appPost({ week: MENU.week, days: allDays() }, { origin: "https://evil.test" }))).status, 403);
  const bad = allDays();
  bad["2026-10-19"].dishId = "mar-1";
  assert.equal((await api.appPost(appPost({ week: MENU.week, days: bad }))).status, 400);
  assert.equal((await api.appPost(appPost({ week: MENU.week, days: allDays("playa") }))).status, 400);
  assert.equal((await api.appPost(appPost({ week: MENU.week, days: {} }))).status, 400);
  assert.equal((await api.appPost(appPost({ week: "2026-11-02", days: allDays() }))).status, 404);
  assert.equal(store.data.has("2026-10-19/choices.json"), false);
});

test("closed days keep what was already sent", async () => {
  const first = setup();
  await first.api.appPost(appPost({ week: MENU.week, days: allDays() }));
  const files = Object.fromEntries(first.store.data);
  const { api } = setup({ files, now: MON_10 });
  const days = allDays("oficina");
  days["2026-10-19"] = null; // Monday is closed: this change is ignored
  const { choices } = await (await api.appPost(appPost({ week: MENU.week, days }))).json();
  assert.equal(choices.days["2026-10-19"].address, "casa");
  assert.equal(choices.days["2026-10-20"].address, "oficina");
});

test("a failed webhook still saves, and reports notified: false", async () => {
  for (const hookStatus of [500, "throw"]) {
    const { api, store } = setup({ hookStatus });
    const body = await (await api.appPost(appPost({ week: MENU.week, days: allDays() }))).json();
    assert.equal(body.notified, false);
    assert.ok(store.data.has("2026-10-19/choices.json"));
  }
});

test("re-sending clears Sexto's old cart, but a confirmed order is locked", async () => {
  const { api, store } = setup();
  await api.appPost(appPost({ week: MENU.week, days: allDays() }));
  store.data.set("2026-10-19/order.json", { week: MENU.week, status: "awaiting_payment", total: 1800 });
  assert.equal((await api.appPost(appPost({ week: MENU.week, days: allDays("oficina") }))).status, 200);
  assert.equal(store.data.has("2026-10-19/order.json"), false);

  store.data.set("2026-10-19/order.json", { week: MENU.week, status: "confirmed", total: 1800 });
  assert.equal((await api.appPost(appPost({ week: MENU.week, days: allDays() }))).status, 409);
});

test("Sexto: wrong token gets 404; menu and order writes are validated", async () => {
  const { api, store } = setup({ files: {} });
  assert.equal((await api.sextoPut(sexto("PUT", { menu: MENU }, { token: "nope" }))).status, 404);
  assert.equal((await api.sextoGet(sexto("GET", null, { token: "", query: "?week=2026-10-19" }))).status, 404);

  assert.equal((await api.sextoPut(sexto("PUT", { menu: { ...MENU, days: [] } }))).status, 400);
  assert.equal((await api.sextoPut(sexto("PUT", { menu: MENU }))).status, 200);
  assert.equal(store.data.get("2026-10-19/menu.json").week, "2026-10-19");

  const order = { week: MENU.week, status: "awaiting_payment", total: 1800 };
  assert.equal((await api.sextoPut(sexto("PUT", { order }))).status, 404); // no choices yet
  await api.appPost(appPost({ week: MENU.week, days: allDays() }));
  assert.equal((await api.sextoPut(sexto("PUT", { order: { ...order, status: "paid?" } }))).status, 400);
  assert.equal((await api.sextoPut(sexto("PUT", { order }))).status, 200);

  const week = await (await api.sextoGet(sexto("GET", null, { query: "?week=2026-10-19" }))).json();
  assert.equal(week.order.status, "awaiting_payment");
  assert.equal(week.choices.plan.count, 7);
});

test("GET includes past weeks as history", async () => {
  const past = { week: "2026-10-12", days: { "2026-10-12": { dishId: "x", dish: "Pollo al curry con arroz", address: "casa" } }, plan: { pay: 0 } };
  const { api } = setup({ files: { "2026-10-19/menu.json": MENU, "2026-10-12/choices.json": past, "2026-10-12/order.json": { status: "confirmed", total: 1800 } } });
  const body = await (await api.appGet(appGet())).json();
  assert.equal(body.history.length, 1);
  assert.equal(body.history[0].order.total, 1800);
});
