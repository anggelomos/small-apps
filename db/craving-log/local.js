// Local-only helpers for the scripts (migrations, import, rollback). They run on lomos-local as the schema owner.
import fs from "node:fs";
import os from "node:os";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

const CREDENTIALS = `${os.homedir()}/home-server-configs/homelab-stack/supabase/credentials`;

/** KEY=value pairs from a private env file; values never leave this process. */
export function readEnvFile(path) {
  return Object.fromEntries(fs.readFileSync(path, "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
}

/** drizzle + pool, connected as the craving_log owner role (credentials/craving_log.env, 0600). */
export function connectOwner(file = process.env.CRAVING_LOG_PG_ENV || `${CREDENTIALS}/craving_log.env`) {
  const e = readEnvFile(file);
  const pool = new pg.Pool({ host: e.PGHOST, port: Number(e.PGPORT), database: e.PGDATABASE, user: e.PGUSER, password: e.PGPASSWORD, max: 2 });
  return { db: drizzle({ client: pool }), pool };
}

/** A Notion token with LogsDB access, from NOTION_TOKEN or a private env file (NOTION_ENV_FILE). */
export function notionToken() {
  if (process.env.NOTION_TOKEN) return process.env.NOTION_TOKEN;
  if (process.env.NOTION_ENV_FILE) return readEnvFile(process.env.NOTION_ENV_FILE).NOTION_TOKEN;
  throw new Error("set NOTION_TOKEN or NOTION_ENV_FILE (a 0600 file with NOTION_TOKEN=...)");
}
