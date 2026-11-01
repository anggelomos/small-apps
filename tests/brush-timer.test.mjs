// Brush Timer: zone order, cue timeline and tooth layout, evaluated from the page's own script.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const html = readFileSync("brush-timer/index.html", "utf8");
const script = html.slice(html.indexOf("const DEFAULTS"), html.lastIndexOf("init();"));
const between = (a, b) => script.slice(script.indexOf(a), script.indexOf(b));

const load = (settings = {}) => new Function(`
  ${between("const DEFAULTS", "const svgEl")}
  const settings = { ...DEFAULTS, ...${JSON.stringify(settings)} };
  ${between("const st = {", "function fire(")}
  ${between("function position(", "const $ = ")}
  return { DEFAULTS, RANGES, STEPS, WARN_TICKS_S, G, st, buildEvents, position, toothFill, sweep };
`)();

test("zones run UR, BR, UL, BL, UF, BF, then the tongue", () => {
  const { STEPS } = load();
  assert.deepEqual(STEPS.map((s) => s.short), ["UR", "BR", "UL", "BL", "UF", "BF", "T"]);
  assert.deepEqual(STEPS.map((s) => s.label), ["Upper right", "Bottom right", "Upper left", "Bottom left", "Upper front", "Bottom front", "Tongue"]);
});

test("defaults: 5 s startup, 30 s per zone, auto-start off, mirror off, system theme", () => {
  const { DEFAULTS, RANGES } = load();
  assert.deepEqual(DEFAULTS, { startup: 5, sector: 30, autoStart: false, mirror: false, theme: "system" });
  assert.deepEqual(RANGES, { startup: [0, 15, 1], sector: [10, 60, 5] });
});

test("cue timeline: countdown ticks, 3 warning ticks before every change, chord at 3:35", () => {
  const { st, buildEvents } = load();
  buildEvents();
  const at = (cue) => st.events.filter((e) => e.cue === cue).map((e) => e.t / 1000);
  assert.deepEqual(at("count"), [0, 1, 2, 3, 4]);
  assert.deepEqual(at("start"), [5]);
  assert.deepEqual(at("change"), [35, 65, 95, 125, 155, 185]);
  assert.deepEqual(at("end"), [215]);
  assert.equal(at("warn").length, 21);
  for (const t of [...at("change"), ...at("end")]) for (const w of [3, 2, 1]) assert.ok(at("warn").includes(t - w), `tick at ${t - w}`);
});

test("position follows real elapsed time", () => {
  const { st, position } = load({ startup: 5, sector: 30 });
  st.phase = "running";
  assert.equal(position(2000).phase, "countdown");
  assert.equal(position(2000).count, 3);
  assert.deepEqual(position(5000 + 30000 + 15000), { phase: "running", step: 1, progress: 0.5, left: 15 });
  assert.equal(position(215000).phase, "done");
});

test("14 teeth per jaw, split 4 / 4 / 6 per side and front", () => {
  const { G } = load();
  assert.equal(G.all.length, 28);
  const zone = (i) => G.all.filter((t) => t.zone === i);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => zone(i).length), [4, 4, 4, 4, 6, 6]);
  // FDI quadrants: 1 upper right, 2 upper left, 3 lower left, 4 lower right.
  const quads = (i) => [...new Set(zone(i).map((t) => Math.floor(t.fdi / 10)))].sort();
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(quads), [[1], [4], [2], [3], [1, 2], [3, 4]]);
  for (let i = 0; i < 6; i++) {
    assert.equal(zone(i)[0].p0, 0);
    assert.ok(Math.abs(zone(i).at(-1).p1 - 1) < 1e-9);
  }
  // The user's right is on the right of the screen.
  for (const t of G.all) assert.equal(t.x > 160, [1, 4].includes(Math.floor(t.fdi / 10)), `tooth ${t.fdi}`);
});

test("teeth fill in brushing order and never ahead of the zone", () => {
  const { G, toothFill, sweep } = load();
  const s = { phase: "running", step: 0, progress: 0.5 };
  const ur = G.all.filter((t) => t.zone === 0);
  assert.deepEqual(ur.map((t) => t.fdi), [17, 16, 15, 14]); // back molar → premolar
  assert.equal(toothFill(s, ur[0]), 1);
  assert.equal(toothFill(s, ur[3]), 0);
  assert.equal(toothFill(s, G.all.find((t) => t.zone === 1)), 0);
  const half = sweep(ur[1], 0.5), full = sweep(ur[1], 1);
  assert.ok(half.width > 0 && half.width < full.width);
});

test("dashboard card links the app with a short description", () => {
  const dash = readFileSync("index.html", "utf8");
  const card = dash.match(/<a class="app-card[^"]*" href="\/brush-timer\/"[\s\S]*?<\/a>/);
  assert.ok(card, "card exists");
  const desc = card[0].match(/class="desc">([^<]+)</)[1];
  assert.ok(desc.length <= 65, desc);
});

test("offline shell lists the page and its fonts, and they exist", () => {
  const sw = readFileSync("sw.js", "utf8");
  const files = [...sw.matchAll(/"(\/brush-timer\/[^"]*)"/g)].map((m) => m[1]);
  assert.ok(files.includes("/brush-timer/"));
  for (const f of files.filter((f) => !f.endsWith("/"))) assert.ok(existsSync(f.slice(1)), f);
  for (const w of [400, 500, 600, 700]) assert.ok(files.includes(`/brush-timer/barlow-semi-condensed-${w}.woff2`));
  assert.doesNotMatch(html, /fonts\.googleapis|fonts\.gstatic/);
});
