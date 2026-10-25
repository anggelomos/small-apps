// Morning Pages' own drizzle-kit config (drizzle.config.js is Craving Log's), so each schema keeps one migration owner:
//   npx drizzle-kit generate --config drizzle.morning-pages.config.js
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./db/morning-pages/schema.js",
  out: "./db/morning-pages/migrations",
  schemaFilter: ["morning_pages"],
  migrations: { schema: "morning_pages" },
});
