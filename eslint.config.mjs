import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";
import tseslint from "typescript-eslint";

// Modules that must stay pure TypeScript: no React, no Next.js, no browser APIs,
// and no imports from the UI-facing layers. They run in Node for tests and in a
// Web Worker in the browser.
const pureModules = [
  "src/vim/**",
  "src/solver/**",
  "src/tasks/**",
  "src/skills/**",
  "src/content/**",
  "src/stats/**",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "next-env.d.ts",
  ]),
  {
    files: ["**/*.{ts,tsx,mts}"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        { considerDefaultExhaustiveForUnions: true },
      ],
    },
  },
  {
    files: pureModules,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react", "react/*", "react-dom", "react-dom/*"],
              message: "Pure modules must not depend on React.",
            },
            {
              group: ["next", "next/*"],
              message: "Pure modules must not depend on Next.js.",
            },
            {
              regex: "^(@/|(\\.\\./)+)(app|ui|storage|worker)(/|$)",
              message:
                "Pure modules must not import from app, ui, storage or worker.",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        ...[
          "window",
          "document",
          "navigator",
          "localStorage",
          "sessionStorage",
          "indexedDB",
        ].map((name) => ({
          name,
          message: "Pure modules must not use browser APIs.",
        })),
      ],
    },
  },
  prettier,
]);

export default eslintConfig;
