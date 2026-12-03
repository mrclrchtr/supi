import { defineConfig } from "vitest/config";

export default defineConfig({
  root: import.meta.dirname,
  test: {
    include: ["__tests__/acceptance/**/*.acceptance.ts"],
    pool: "threads",
    // Each file starts its own server in its own temporary workspace, so files run in parallel.
    // Three workers match the smallest CI runner (3 vCPU on macOS).
    maxWorkers: 3,
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // Writes LSP debug events of failed tests and suite hooks when SUPI_TEST_DEBUG_DIR is set.
    setupFiles: ["../supi-lsp/__tests__/helpers/server-test-debug.ts"],
  },
});
