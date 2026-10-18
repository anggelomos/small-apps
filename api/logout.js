// POST -> 204 and clears this device's session cookie.
import { clearedCookie, sameOrigin } from "./_lib/session.js";

export function POST(request) {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: { "cache-control": "no-store", "set-cookie": clearedCookie() } });
}
