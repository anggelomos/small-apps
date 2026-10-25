// Guards everything under /private/, the session check, and private app APIs. Logged-out requests get a bare 404/401.
import { next } from "@vercel/functions";
import { needsRenewal, sessionCookie, sessionFromRequest, signSession } from "./api/_lib/session.js";

export const config = {
  runtime: "nodejs",
  matcher: ["/private", "/private/:path*", "/api/me", "/api/morning-visualization/:path*", "/api/craving-log", "/api/morning-pages"],
};

export default function middleware(request) {
  const secret = process.env.SESSION_SECRET;
  const session = sessionFromRequest(request, secret);
  if (!session) {
    const api = new URL(request.url).pathname.startsWith("/api/");
    return new Response(api ? null : "Not found", {
      status: api ? 401 : 404,
      headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
    });
  }
  const headers = { "cache-control": "private, no-store", "x-robots-tag": "noindex" };
  if (needsRenewal(session)) headers["set-cookie"] = sessionCookie(signSession(secret));
  return next({ headers });
}
