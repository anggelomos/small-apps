// Replaces the morning visualization audio in the private Blob store (the app always plays the current file).
// Usage: BLOB_READ_WRITE_TOKEN=... node scripts/upload-morning-visualization.mjs path/to/audio.mp3
import { readFile } from "node:fs/promises";
import { put } from "@vercel/blob";
import { AUDIO_PATHNAME } from "../api/morning-visualization/audio.js";

const file = process.argv[2];
if (!file || !process.env.BLOB_READ_WRITE_TOKEN) {
  console.error("Usage: BLOB_READ_WRITE_TOKEN=... node scripts/upload-morning-visualization.mjs path/to/audio.mp3");
  process.exit(1);
}

const blob = await put(AUDIO_PATHNAME, await readFile(file), {
  access: "private",
  contentType: "audio/mpeg",
  addRandomSuffix: false,
  allowOverwrite: true,
});
console.log(`Uploaded ${blob.pathname}`);
