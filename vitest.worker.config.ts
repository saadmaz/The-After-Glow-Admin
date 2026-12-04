import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

const p = (s: string) => fileURLToPath(new URL(s, import.meta.url));

// Same aliases as wrangler.jsonc: the Cloud Functions action code runs on the REST stand-ins.
export default defineConfig({
  resolve: {
    alias: {
      "firebase-admin/app": p("./worker/shims/app.ts"),
      "firebase-admin/firestore": p("./worker/shims/firestore.ts"),
      "firebase-admin/auth": p("./worker/shims/auth.ts"),
      "firebase-admin/storage": p("./worker/shims/storage.ts"),
      "firebase-functions/v2/https": p("./worker/shims/https.ts"),
      "firebase-functions/v2/scheduler": p("./worker/shims/scheduler.ts"),
      "firebase-functions/v2": p("./worker/shims/functions-v2.ts"),
      "@shared": p("./shared"),
      zod: p("./node_modules/zod"),
    },
  },
  test: { globals: true, environment: "node", include: ["tests/worker/**/*.test.ts"], testTimeout: 15000, hookTimeout: 30000, fileParallelism: false },
});
