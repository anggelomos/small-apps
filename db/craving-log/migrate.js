import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";

export const MIGRATIONS_DIR = fileURLToPath(new URL("./migrations", import.meta.url));

/**
 * Applies pending drizzle-kit migrations, tracked in craving_log.__drizzle_migrations like drizzle's own migrator.
 * Drizzle's migrator first runs CREATE SCHEMA IF NOT EXISTS, which Postgres refuses without CREATE on the whole
 * database; the craving_log role only owns its schema (made by the homelab new-project helper), so that step is skipped.
 */
export async function runMigrations(db) {
  const migrations = readMigrationFiles({ migrationsFolder: MIGRATIONS_DIR });
  await db.execute(sql`CREATE TABLE IF NOT EXISTS craving_log.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`);
  let applied = 0;
  await db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE craving_log.__drizzle_migrations IN EXCLUSIVE MODE`);
    const last = await tx.execute(sql`SELECT created_at FROM craving_log.__drizzle_migrations ORDER BY created_at DESC LIMIT 1`);
    const lastMillis = Number(last.rows[0]?.created_at ?? -1);
    for (const m of migrations) {
      if (m.folderMillis <= lastMillis) continue;
      for (const stmt of m.sql) if (stmt.trim()) await tx.execute(sql.raw(stmt));
      await tx.execute(sql`INSERT INTO craving_log.__drizzle_migrations (hash, created_at) VALUES (${m.hash}, ${m.folderMillis})`);
      applied++;
    }
  });
  return applied;
}
