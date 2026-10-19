import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import middleware from "../middleware.js";
import { AUDIO_PATHNAME, audioHandler } from "../api/morning-visualization/audio.js";
import { COOKIE_NAME, signSession } from "../api/_lib/session.js";

const SESSION_SECRET = "test-session-secret";
process.env.SESSION_SECRET = SESSION_SECRET;
process.env.MORNING_VISUALIZATION_READ_WRITE_TOKEN = "test-blob-token";

const AUDIO = "/api/morning-visualization/audio";
const request = (token, headers = {}) => new Request("https://site.test" + AUDIO, {
  headers: { host: "site.test", ...(token ? { cookie: `${COOKIE_NAME}=${token}` } : {}), ...headers },
});

function fakeBlob(response) {
  const calls = [];
  const getBlob = async (pathname, options) => {
    calls.push({ pathname, options });
    if (response instanceof Error) throw response;
    return response;
  };
  return { calls, GET: audioHandler(getBlob) };
}

const blobResult = (body, headers) => ({ statusCode: 200, stream: new Blob([body]).stream(), headers: new Headers(headers) });

test("audio: logged out gets 401 from middleware and the function, without touching Blob", async () => {
  const { calls, GET } = fakeBlob(blobResult("x", {}));
  for (const token of [null, "garbage", signSession("other-secret")]) {
    assert.equal(middleware(request(token)).status, 401);
    const res = await GET(request(token));
    assert.equal(res.status, 401);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
  assert.equal(calls.length, 0);
});

test("audio: streams the private blob, uncached", async () => {
  const { calls, GET } = fakeBlob(blobResult("mp3", { "content-type": "audio/mpeg", "content-length": "3" }));
  const res = await GET(request(signSession(SESSION_SECRET)));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "mp3");
  assert.equal(res.headers.get("content-type"), "audio/mpeg");
  assert.equal(res.headers.get("accept-ranges"), "bytes");
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(calls[0].pathname, AUDIO_PATHNAME);
  assert.equal(calls[0].options.access, "private");
  assert.equal(calls[0].options.token, "test-blob-token");
  assert.deepEqual(calls[0].options.headers, {});
});

test("audio: forwards Range and answers 206 with Content-Range", async () => {
  const { calls, GET } = fakeBlob(blobResult("ab", { "content-type": "audio/mpeg", "content-length": "2", "content-range": "bytes 10-11/3000" }));
  const res = await GET(request(signSession(SESSION_SECRET), { range: "bytes=10-11" }));
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), "bytes 10-11/3000");
  assert.equal(res.headers.get("content-length"), "2");
  assert.deepEqual(calls[0].options.headers, { range: "bytes=10-11" });
});

test("audio: missing blob is 404, bad range 416, other Blob errors 502", async () => {
  const token = signSession(SESSION_SECRET);
  assert.equal((await fakeBlob(null).GET(request(token))).status, 404);
  assert.equal((await fakeBlob(new Error("Failed to fetch blob: 416 Range Not Satisfiable")).GET(request(token))).status, 416);
  assert.equal((await fakeBlob(new Error("Failed to fetch blob: 500 Internal")).GET(request(token))).status, 502);
});

test("audio: the page is noindex and plays from the protected API, not a file in the repo", () => {
  const html = readFileSync("private/morning-visualization/index.html", "utf8");
  assert.match(html, /noindex/);
  assert.match(html, /src="\/api\/morning-visualization\/audio"/);
  assert.doesNotMatch(html, /\.mp3/);
});
