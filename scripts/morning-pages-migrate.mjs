// Applies db/morning-pages/migrations as the morning_pages owner (lomos-local only).
//   node scripts/morning-pages-migrate.mjs
import { connectOwner } from "../db/morning-pages/local.js";
import { runMigrations } from "../db/morning-pages/migrate.js";

const { db, pool } = connectOwner();
try {
  console.log(`applied ${await runMigrations(db)} migration(s)`);
} finally {
  await pool.end();
}
