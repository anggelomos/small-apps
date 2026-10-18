// Signed session cookie: "v1.<issuedAtSeconds>.<base64url HMAC-SHA256>".
// Logging out everywhere = rotating SESSION_SECRET (see README), which invalidates every cookie.
import { createHmac, timingSafeEqual } from "node:crypto";

export const COOKIE_NAME = "__Host-sa";
export const MAX_AGE_SECONDS = 400 * 24 * 60 * 60; // the longest cookie lifetime browsers allow
export const RENEW_AFTER_SECONDS = 24 * 60 * 60; // reissue at most once a day on visits

const nowSeconds = (nowMs) => Math.floor(nowMs / 1000);

function signature(secret, payload) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function signSession(secret, nowMs = Date.now()) {
  if (!secret) throw new Error("SESSION_SECRET is not set");
  const payload = `v1.${nowSeconds(nowMs)}`;
  return `${payload}.${signature(secret, payload)}`;
}

// Returns { issuedAt } for a valid token, otherwise null.
export function verifySession(secret, token, nowMs = Date.now()) {
  if (!secret || typeof token !== "string") return null;
  const match = /^(v1\.(\d{1,12}))\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return null;
  const [, payload, issued, sig] = match;
  const expected = Buffer.from(signature(secret, payload));
  if (!timingSafeEqual(expected, Buffer.from(sig))) return null;
  const issuedAt = Number(issued);
  const age = nowSeconds(nowMs) - issuedAt;
  if (age < -300 || age > MAX_AGE_SECONDS) return null;
  return { issuedAt };
}

export function needsRenewal(session, nowMs = Date.now()) {
  return nowSeconds(nowMs) - session.issuedAt > RENEW_AFTER_SECONDS;
}

export function readCookie(request, name = COOKIE_NAME) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

export function sessionFromRequest(request, secret = process.env.SESSION_SECRET, nowMs = Date.now()) {
  return verifySession(secret, readCookie(request), nowMs);
}

export function sessionCookie(token) {
  return `${COOKIE_NAME}=${token}; Max-Age=${MAX_AGE_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

export function clearedCookie() {
  return `${COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

// Blocks cross-site POSTs on top of SameSite=Lax.
export function sameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || new URL(request.url).host;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
