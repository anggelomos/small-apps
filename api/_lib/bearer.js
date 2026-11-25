// Bearer-token auth for bot endpoints (Sexto, GLC - Mental Health): constant-time compare of SHA-256 hashes.
import { createHash, timingSafeEqual } from "node:crypto";

export function sameSecret(given, expected) {
  if (!expected || typeof given !== "string") return false;
  const hash = (s) => createHash("sha256").update(s).digest();
  return timingSafeEqual(hash(given), hash(expected));
}

export const bearer = (request) => (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
