import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "functions/lib", "src/routeTree.gen.ts", "src/components/ui", ".emulator-data", "coverage"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: { ecmaVersion: 2022, globals: { ...globals.browser, ...globals.node } },
    plugins: { "react-hooks": reactHooks, "react-refresh": reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Many admin modules export small helpers next to components; this only affects HMR granularity.
      "react-refresh/only-export-components": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    // Security guard: the admin SPA must never write Firestore directly. Every change goes through
    // the audited `admin` Cloud Function (callAdmin / useAdminAction). Rules deny client writes anyway.
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "firebase/firestore",
              importNames: ["setDoc", "addDoc", "updateDoc", "deleteDoc", "writeBatch", "runTransaction"],
              message: "Admin writes must go through the `admin` Cloud Function (useAdminAction), never directly to Firestore.",
            },
          ],
        },
      ],
    },
  },
);
