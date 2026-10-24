// The logged-out site must not mention private apps, the login, or where it lives.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const hiddenDirs = readdirSync(".").filter((name) => /^[0-9a-f]{16}$/.test(name));
const PUBLIC_FILES = ["index.html", "sw.js", "manifest.webmanifest"];
const FORBIDDEN = [/private/i, /log ?out/i, /log ?in/i, /\bpublic\b/i, /enter your code/i, /__Host-/];
const hiddenPatterns = () => [/login-\w/i, ...hiddenDirs.map((dir) => new RegExp(dir))];

test("exactly one hidden login folder", () => {
  assert.equal(hiddenDirs.length, 1);
});

for (const file of PUBLIC_FILES) {
  test(`${file} has no private mentions`, () => {
    const text = readFileSync(file, "utf8");
    for (const pattern of [...FORBIDDEN, ...hiddenPatterns()]) assert.doesNotMatch(text, pattern, `${file} matches ${pattern}`);
  });
}

test("README and AGENTS.md don't reveal the way in", () => {
  for (const file of ["README.md", "AGENTS.md"]) {
    const text = readFileSync(file, "utf8");
    for (const pattern of hiddenPatterns()) assert.doesNotMatch(text, pattern, `${file} matches ${pattern}`);
  }
});

test("hidden login page is noindex and has no private app names", () => {
  const html = readFileSync(`${hiddenDirs[0]}/index.html`, "utf8");
  assert.match(html, /noindex/);
  const names = [...readFileSync("private/session.js", "utf8").matchAll(/name: "([^"]+)"/g)].map((m) => m[1]);
  for (const name of names) assert.doesNotMatch(html, new RegExp(name, "i"));
});

test("service worker only caches the public shell", () => {
  const src = readFileSync("sw.js", "utf8");
  const shell = new Function(`${src.split("self.addEventListener")[0]}; return CACHEABLE_PREFIXES;`)();
  assert.deepEqual(shell, ["/", "/brush-timer/", "/meal-prep-cook/", "/meal-prep/", "/qr-code/", "/assets/"]);
});
