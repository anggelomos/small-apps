// GET -> 200 with the logged-in dashboard module, or 401. Also guarded by middleware.js.
import { sessionFromRequest } from "./_lib/session.js";

export function GET(request) {
  if (!sessionFromRequest(request)) return new Response(null, { status: 401, headers: { "cache-control": "no-store" } });
  return Response.json({ module: "/private/session.js" }, { headers: { "cache-control": "private, no-store" } });
}
