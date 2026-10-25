// Local-only helper for the scripts: connects on lomos-local as the morning_pages schema owner.
import os from "node:os";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { readEnvFile } from "../craving-log/local.js";

const CREDENTIALS = `${os.homedir()}/home-server-configs/homelab-stack/supabase/credentials`;

/** drizzle + pool, connected as the morning_pages owner role (credentials/morning_pages.env, 0600). */
export function connectOwner(file = process.env.MORNING_PAGES_PG_ENV || `${CREDENTIALS}/morning_pages.env`) {
  const e = readEnvFile(file);
  const pool = new pg.Pool({ host: e.PGHOST, port: Number(e.PGPORT), database: e.PGDATABASE, user: e.PGUSER, password: e.PGPASSWORD, max: 2 });
  return { db: drizzle({ client: pool }), pool };
}
