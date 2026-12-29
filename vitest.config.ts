import { mkdirSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";
import { piRuntimeTests } from "./scripts/pi-runtime-tests.mjs";

// Collect test temp files under one fixed directory instead of thousands of top-level $TMPDIR
// entries (#597). It must stay outside any Git repository, because workspace fixtures would
// otherwise inherit the parent repo's ignore rules. No code deletes it; the OS temp purge does.
const testTmpDir = join(tmpdir(), "supi-vitest");
mkdirSync(testTmpDir, { recursive: true });

// Git exports GIT_DIR and related variables to hooks and to `git rebase --exec` in a linked
// worktree. Fixture repositories that run git with process.env would then operate on this
// repository instead of their temporary directory (`git init` once set core.bare=true here).
// Workers inherit this process's environment; the list is `git rev-parse --local-env-vars`.
for (const name of [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CONFIG",
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_COUNT",
  "GIT_OBJECT_DIRECTORY",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_GRAFT_FILE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_REPLACE_REF_BASE",
  "GIT_PREFIX",
  "GIT_SHALLOW_FILE",
  "GIT_COMMON_DIR",
]) {
  delete process.env[name];
}

// Ignore the known benign vscode-jsonrpc stream-destroyed rejection that can
// surface during optional LSP integration-test shutdown on some servers.
function isBenignVscodeJsonRpcShutdownNoise(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  const type = "type" in error ? (error as { type?: unknown }).type : undefined;
  const code = "code" in error ? (error as { code?: unknown }).code : undefined;
  const message = "message" in error ? (error as { message?: unknown }).message : undefined;
  const stack = "stack" in error ? (error as { stack?: unknown }).stack : undefined;

  return (
    type === "Unhandled Rejection" &&
    code === "ERR_STREAM_DESTROYED" &&
    message === "Cannot call write after a stream was destroyed" &&
    typeof stack === "string" &&
    stack.includes("vscode-jsonrpc")
  );
}

// Tests that start real language-server processes. They compete for CPU with the unit suite and
// time out under full parallel load, so they run in their own project after it finishes.
const serverTests = [
  "packages/supi-settings/__tests__/integration/typescript-lsp-benchmark.test.mjs",
  "packages/supi-lsp/__tests__/integration/**/*.test.ts",
  "packages/supi-code-intelligence/__tests__/integration/substrate/lsp/**/*.test.ts",
];

// Worker threads start faster than forks. They cannot call process.chdir(), and their process.env
// changes do not reach os.homedir(): pass cwd explicitly. The shared setup file isolates Pi's
// agent directory per test file through PI_CODING_AGENT_DIR, which getAgentDir() reads on demand.
const unitPool = "threads";

// Every option lives here: Vitest runs from the repository root and ignores package-level configs.
const landExclusions =
  !process.env.CI &&
  process.env.DEVKIT_LAND_ACTIVE === "1" &&
  process.env.DEVKIT_LAND_METRICS_FILE &&
  process.env.SUPI_LAND_REMAINDER === "1"
    ? ["packages/supi-tree-sitter/**"]
    : [];
delete process.env.SUPI_LAND_REMAINDER;

export default defineConfig({
  test: {
    testTimeout: 5000,
    hookTimeout: 5000,
    fsModuleCache: true,
    // Leave CPU headroom for other worktrees during local land checks.
    maxWorkers: !process.env.CI && availableParallelism() > 4 ? 4 : undefined,
    env: {
      // Release fixtures must never append to a real Actions step or retain runner artifacts.
      GITHUB_OUTPUT: "",
      GITHUB_STEP_SUMMARY: "",
      GITHUB_RUN_ID: "",
      GITHUB_RUN_ATTEMPT: "",
      RUNNER_TEMP: "",
      TMPDIR: testTmpDir,
      TMP: testTmpDir,
      TEMP: testTmpDir,
      // Git starts detached maintenance after a commit. Its lock files appear and vanish inside
      // fixture repositories while tests copy or delete them, which fails with ENOENT.
      // advice.defaultBranchName: fixture `git init` calls print a 13-line hint to the test output.
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "maintenance.auto",
      GIT_CONFIG_VALUE_0: "false",
      GIT_CONFIG_KEY_1: "advice.defaultBranchName",
      GIT_CONFIG_VALUE_1: "false",
      // Inside a Herdr pane, SuPi drops title decorations and calls the real `herdr` CLI.
      // Tests that need Herdr behavior stub these variables themselves.
      HERDR_ENV: "",
      HERDR_PANE_ID: "",
      // Inside a Herdr app (herdr-core) terminal, SuPi drops title decorations too.
      HC_TERMINAL_ID: "",
      EXA_API_KEY: "",
      SUPI_REVIEW_PROVIDER_TRACE: "",
    },
    // Give every test file its own Pi agent directory before subject modules load, so global
    // config reads and writes never touch the host's ~/.pi/agent.
    setupFiles: ["./scripts/vitest-agent-dir.mjs"],
    exclude: ["**/node_modules/**", "**/.worktrees/**", "**/.scratch/**", "**/dist/**"],
    onUnhandledError(error) {
      if (isBenignVscodeJsonRpcShutdownNoise(error)) {
        return false;
      }
    },
    projects: [
      {
        test: {
          name: "unit",
          include: ["**/*.test.{ts,mjs}"],
          // Project-level excludes override Vitest's CLI --exclude.
          exclude: [...serverTests, ...piRuntimeTests, ...landExclusions],
          pool: unitPool,
          // Each test file re-imports its dependencies. Pi alone is about 1,700 modules, so
          // pre-bundle it and TypeBox into single files (cached in node_modules/.vite).
          deps: {
            optimizer: {
              ssr: {
                enabled: true,
                include: [
                  "@earendil-works/pi-coding-agent",
                  "@earendil-works/pi-ai",
                  "@earendil-works/pi-tui",
                  "typebox",
                  "typebox/value",
                ],
              },
            },
          },
          sequence: { groupOrder: 0 },
        },
      },
      {
        test: {
          name: "pi-runtime",
          include: piRuntimeTests,
          exclude: landExclusions,
          pool: unitPool,
          sequence: { groupOrder: 0 },
        },
      },
      {
        test: {
          name: "servers",
          include: serverTests,
          // Writes per-test LSP debug events when SUPI_TEST_DEBUG_DIR is set.
          setupFiles: ["packages/supi-lsp/__tests__/helpers/server-test-debug.ts"],
          testTimeout: 10_000,
          hookTimeout: 30_000,
          // Three workers already saturate the 3-vCPU macOS CI runner: four were no faster there,
          // and six timed out.
          maxWorkers: 3,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
