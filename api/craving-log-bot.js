// POST -> the GLC - Mental Health bot writes one craving entry to craving_log.entries (source = glc-mental-health).
// Bearer CRAVING_LOG_BOT_TOKEN, not a session: deliberately left out of the middleware.js matcher.
import { createCravingLogBot } from "./_lib/craving-log.js";

export const POST = createCravingLogBot();
