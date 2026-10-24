import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./db/craving-log/schema.js",
  out: "./db/craving-log/migrations",
  schemaFilter: ["craving_log"],
  migrations: { schema: "craving_log" },
});
