// Bundles the functions with esbuild so the shared/ domain code (outside this folder) is inlined —
// Firebase only uploads the functions/ directory on deploy.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

await build({
  entryPoints: ["src/index.ts"],
  outfile: "lib/index.js",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  external: ["firebase-admin", "firebase-functions"],
  // Force a single zod copy (shared/ would otherwise resolve the root node_modules one).
  alias: {
    "@shared": fileURLToPath(new URL("../shared", import.meta.url)),
    zod: fileURLToPath(new URL("./node_modules/zod", import.meta.url)),
  },
  banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
  logLevel: "info",
});
