// POST -> writes one finished Craving Log flow to LogsDB in Notion (NOTION_TOKEN, LogsDB access only).
// Logged out -> 401 (also guarded by middleware.js).
import { createCravingLog } from "./_lib/craving-log.js";

export const POST = createCravingLog();
