// GET -> streams the morning visualization MP3 from the private Blob store, with Range support for seeking.
// Logged out -> 401 (also guarded by middleware.js). The audio never gets a public URL.
import { get } from "@vercel/blob";
import { sessionFromRequest } from "../_lib/session.js";

export const AUDIO_PATHNAME = "morning-visualization/audio.mp3";
// Its own store, connected with a prefix so it doesn't clash with the project's other BLOB_READ_WRITE_TOKEN.
export const TOKEN_ENV = "MORNING_VISUALIZATION_READ_WRITE_TOKEN";
const PASS_HEADERS = ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"];

export function audioHandler(getBlob = get) {
  return async function GET(request) {
    if (!sessionFromRequest(request)) return new Response(null, { status: 401, headers: { "cache-control": "no-store" } });

    const range = request.headers.get("range");
    let result;
    try {
      result = await getBlob(AUDIO_PATHNAME, {
        access: "private", useCache: false, token: process.env[TOKEN_ENV], headers: range ? { range } : {},
      });
    } catch (error) {
      const status = /\b416\b/.test(error?.message) ? 416 : 502;
      return new Response(null, { status, headers: { "cache-control": "no-store" } });
    }
    if (!result?.stream) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });

    const headers = new Headers({ "cache-control": "private, no-store", "accept-ranges": "bytes" });
    for (const name of PASS_HEADERS) {
      const value = result.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(result.stream, { status: headers.has("content-range") ? 206 : 200, headers });
  };
}

export const GET = audioHandler();
