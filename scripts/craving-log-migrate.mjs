// Applies db/craving-log/migrations as the craving_log owner (lomos-local only).
//   node scripts/craving-log-migrate.mjs
import { connectOwner } from "../db/craving-log/local.js";
import { runMigrations } from "../db/craving-log/migrate.js";

const { db, pool } = connectOwner();
try {
  console.log(`applied ${await runMigrations(db)} migration(s)`);
} finally {
  await pool.end();
}
