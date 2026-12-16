import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Let happy-dom provide isolated storage instead of Node 26's file-backed global.
    execArgv: ["--no-experimental-webstorage"],
    // The opt-in PostgreSQL files share one explicitly disposable database and
    // reset it between cases. Keep files parallel for normal unit runs, but
    // serialize the guarded integration run so one harness cannot truncate
    // another harness's active fixture.
    fileParallelism: process.env.UREDAN_RUN_DB_INTEGRATION !== "1",
    hookTimeout: 30_000,
    testTimeout: 30_000
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url))
    }
  }
});
