// POST -> writes one finished Craving Log flow to craving_log.entries in the self-hosted Supabase Postgres
// (CRAVING_LOG_SUPABASE_* + CRAVING_LOG_CF_ACCESS_*, insert-only). Logged out -> 401 (also guarded by middleware.js).
import { createCravingLog } from "./_lib/craving-log.js";

export const POST = createCravingLog();
