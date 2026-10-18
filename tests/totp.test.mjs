import test from "node:test";
import assert from "node:assert/strict";
import { base32Decode, base32Encode, hotp, verifyTotp } from "../api/_lib/totp.js";

const RFC_KEY = Buffer.from("12345678901234567890"); // RFC 6238 Appendix B, SHA-1
const RFC_SECRET = base32Encode(RFC_KEY);
const at = (seconds) => seconds * 1000;
const code = (seconds) => hotp(RFC_KEY, Math.floor(seconds / 30));

test("RFC 6238 SHA-1 test vectors (8 digits)", () => {
  const vectors = [
    [59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"],
    [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"],
  ];
  for (const [t, expected] of vectors) assert.equal(hotp(RFC_KEY, Math.floor(t / 30), 8), expected);
});

test("base32 round trip", () => {
  assert.equal(RFC_SECRET, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual(base32Decode(RFC_SECRET.toLowerCase()), RFC_KEY);
  assert.throws(() => base32Decode("not base32!"));
});

test("accepts the current code and ±1 step of drift", () => {
  const now = 1_700_000_015;
  assert.ok(verifyTotp(RFC_SECRET, code(now), at(now)));
  assert.ok(verifyTotp(RFC_SECRET, code(now - 30), at(now)));
  assert.ok(verifyTotp(RFC_SECRET, code(now + 30), at(now)));
});

test("rejects codes two steps away", () => {
  const now = 1_700_000_015;
  assert.equal(verifyTotp(RFC_SECRET, code(now - 60), at(now)), false);
  assert.equal(verifyTotp(RFC_SECRET, code(now + 60), at(now)), false);
});

test("rejects malformed input and a missing secret", () => {
  const now = 1_700_000_015;
  for (const bad of ["", "12345", "1234567", "12a456", " 123456", 123456, null, undefined]) {
    assert.equal(verifyTotp(RFC_SECRET, bad, at(now)), false, String(bad));
  }
  assert.equal(verifyTotp("", code(now), at(now)), false);
});
