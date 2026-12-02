import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@shared": fileURLToPath(new URL("./shared", import.meta.url)) } },
  test: { globals: true, environment: "node", include: ["tests/functions/**/*.test.ts"], testTimeout: 30000, hookTimeout: 30000, fileParallelism: false },
});
