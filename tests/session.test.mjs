import test from "node:test";
import assert from "node:assert/strict";
import {
  COOKIE_NAME, MAX_AGE_SECONDS, clearedCookie, needsRenewal, readCookie, sameOrigin,
  sessionCookie, signSession, verifySession,
} from "../api/_lib/session.js";

const SECRET = "test-secret-a";
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

test("round trip", () => {
  const token = signSession(SECRET, NOW);
  assert.deepEqual(verifySession(SECRET, token, NOW), { issuedAt: NOW / 1000 });
});

test("rejects a wrong or rotated secret", () => {
  assert.equal(verifySession("test-secret-b", signSession(SECRET, NOW), NOW), null);
  assert.equal(verifySession("", signSession(SECRET, NOW), NOW), null);
  assert.throws(() => signSession("", NOW));
});

test("rejects tampered tokens", () => {
  const token = signSession(SECRET, NOW);
  const [v, iat, sig] = token.split(".");
  const flip = (s) => (s[0] === "A" ? "B" : "A") + s.slice(1);
  for (const bad of [`${v}.${Number(iat) + 1}.${sig}`, `${v}.${iat}.${flip(sig)}`, `v2.${iat}.${sig}`,
    `${v}.${iat}`, `${token}x`, "", null]) {
    assert.equal(verifySession(SECRET, bad, NOW), null, String(bad));
  }
});

test("rejects tokens older than the max age or from the future", () => {
  const token = signSession(SECRET, NOW);
  assert.ok(verifySession(SECRET, token, NOW + (MAX_AGE_SECONDS - 60) * 1000));
  assert.equal(verifySession(SECRET, token, NOW + (MAX_AGE_SECONDS + 60) * 1000), null);
  assert.equal(verifySession(SECRET, signSession(SECRET, NOW + DAY), NOW), null);
});

test("renews after a day", () => {
  const session = verifySession(SECRET, signSession(SECRET, NOW), NOW);
  assert.equal(needsRenewal(session, NOW + DAY / 2), false);
  assert.equal(needsRenewal(session, NOW + DAY + 1000), true);
});

test("cookie flags", () => {
  const cookie = sessionCookie("abc");
  assert.match(cookie, new RegExp(`^${COOKIE_NAME}=abc;`));
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", `Max-Age=${MAX_AGE_SECONDS}`]) {
    assert.ok(cookie.includes(flag), flag);
  }
  assert.ok(!/domain=/i.test(cookie), "__Host- cookies must not set Domain");
  assert.match(clearedCookie(), /Max-Age=0/);
});

test("reads the cookie among others", () => {
  const request = new Request("https://x.test/", { headers: { cookie: `a=1; ${COOKIE_NAME}=v1.2.abc; b=2` } });
  assert.equal(readCookie(request), "v1.2.abc");
  assert.equal(readCookie(new Request("https://x.test/")), null);
});

test("same-origin check", () => {
  const req = (origin) => new Request("https://site.test/api/login", {
    method: "POST", headers: { host: "site.test", ...(origin ? { origin } : {}) },
  });
  assert.equal(sameOrigin(req("https://site.test")), true);
  assert.equal(sameOrigin(req("https://evil.test")), false);
  assert.equal(sameOrigin(req(null)), false);
  assert.equal(sameOrigin(req("garbage")), false);
});
