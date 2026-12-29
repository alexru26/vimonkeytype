import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts"],
          // Quick alone, but they share the processor with the Neovim tests.
          testTimeout: 20_000,
        },
      },
      {
        resolve: { alias },
        test: {
          // Differential tests against a real headless Neovim (`nvim` must be on PATH).
          name: "nvim",
          environment: "node",
          include: ["tests/diff-nvim/**/*.test.ts"],
          testTimeout: 20_000,
          hookTimeout: 20_000,
          // Each case starts its own Neovim process, so run many at once.
          maxConcurrency: 16,
        },
      },
    ],
  },
});
