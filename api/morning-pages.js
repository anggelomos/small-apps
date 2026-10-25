// POST -> writes one sent page to morning_pages.entries in the self-hosted Supabase Postgres
// (MORNING_PAGES_SUPABASE_* + MORNING_PAGES_CF_ACCESS_*, insert-only). Logged out -> 401 (also guarded by middleware.js).
import { createMorningPages } from "./_lib/morning-pages.js";

export const POST = createMorningPages();
