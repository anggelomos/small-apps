// POST {"code":"123456"} -> 204 + session cookie, or 401. Rate limited by a Vercel Firewall rule.
import { verifyTotp } from "./_lib/totp.js";
import { sameOrigin, sessionCookie, signSession } from "./_lib/session.js";

const reply = (status, headers = {}) =>
  new Response(null, { status, headers: { "cache-control": "no-store", ...headers } });

export async function POST(request) {
  if (!sameOrigin(request)) return reply(403);
  const { TOTP_SECRET, SESSION_SECRET } = process.env;
  if (!TOTP_SECRET || !SESSION_SECRET) return reply(500);
  let code;
  try {
    ({ code } = await request.json());
  } catch {
    return reply(400);
  }
  if (!verifyTotp(TOTP_SECRET, code)) return reply(401);
  return reply(204, { "set-cookie": sessionCookie(signSession(SESSION_SECRET)) });
}
