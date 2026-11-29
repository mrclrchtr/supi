import { describe, expect, it } from "vitest";
import { analyzeRun, classifyBashCommand } from "../tool-fallback-bench/analyze.mjs";

const DIR = "/tmp/bench/runs/baseline/task/0/repo";
const FILES = [
  "README.md",
  "src/config/cache.js",
  "src/config/database.js",
  "src/config/queue.js",
  "src/handlers/getParcel.js",
  "src/handlers/trackParcel.js",
  "src/lib/pagination.js",
];
const classify = (command) => classifyBashCommand(command, FILES, DIR);

// Commands are taken from recorded benchmark sessions.
describe("classifyBashCommand", () => {
  it("attributes viewed files across cd, absolute paths, and globs", () => {
    expect(
      classify('cd src/config; cat database.js cache.js; head -35 queue.js; rg -n "x" .').viewed,
    ).toEqual(["src/config/database.js", "src/config/cache.js", "src/config/queue.js"]);
    expect(classify(`cd ${DIR} && sed -n 5,15p src/handlers/trackParcel.js`).viewed).toEqual([
      "src/handlers/trackParcel.js",
    ]);
    expect(classify("cat src/config/*.js README* 2>/dev/null | head -100").viewed).toEqual([
      "src/config/cache.js",
      "src/config/database.js",
      "src/config/queue.js",
      "README.md",
    ]);
  });

  it("counts a loop that prints its variable and ignores one that only checks files", () => {
    expect(classify('for f in src/handlers/*.js; do echo "== $f"; cat "$f"; done').viewed).toEqual([
      "src/handlers/getParcel.js",
      "src/handlers/trackParcel.js",
    ]);
    expect(classify('for f in src/handlers/*.js; do node --check "$f"; done').viewed).toEqual([]);
  });

  it("does not count searches, output limits, or in-place edits as views", () => {
    const search = classify('rg -n "legacyLog" src | head -100; git ls-files | head -50');
    expect(search).toMatchObject({ viewed: [], search: true, inPlace: false, script: false });

    const edit = classify("sed -i '' -e 's/a/b/' src/lib/pagination.js; npm test 2>&1 | tail -5");
    expect(edit).toMatchObject({ viewed: [], inPlace: true });
    expect(classify("perl -pi -e 's/a/b/' src/handlers/*.js").inPlace).toBe(true);
    // biome-ignore lint/security/noSecrets: shell command under test, not a secret
    expect(classify("python3 - <<'PY'\nopen('README.md').read()\nPY").script).toBe(true);
    expect(classify("node --check src/lib/pagination.js").script).toBe(false);
    // A word of an inline awk program is not a valid glob.
    expect(classify("awk '{for(i=1;i<=NF;i++) n[$i]++} END{print n[1]}' README.md").viewed).toEqual(
      [],
    );
  });
});

describe("analyzeRun", () => {
  const assistant = (...calls) => ({
    type: "message",
    message: {
      role: "assistant",
      stopReason: calls.length > 0 ? "toolUse" : "stop",
      content: calls.map(([id, name, args]) => ({ type: "toolCall", id, name, arguments: args })),
      usage: { input: 1, output: 10, cacheRead: 100, cacheWrite: 5, cost: { total: 0.01 } },
    },
  });
  const result = (toolCallId, isError = false) => ({
    type: "message",
    message: { role: "toolResult", toolCallId, isError },
  });

  it("splits views and changes between Pi's file tools and bash", () => {
    const entries = [
      assistant(
        ["1", "read", { path: `${DIR}/src/config/cache.js` }],
        ["2", "bash", { command: "cat src/config/queue.js" }],
        // A blocked or failed bash call printed nothing the analysis can rely on.
        ["3", "bash", { command: "cat src/config/database.js" }],
      ),
      result("1"),
      result("2"),
      result("3", true),
      assistant(
        ["4", "edit", { path: "src/config/cache.js" }],
        ["5", "edit", { path: "README.md" }],
        ["6", "bash", { command: "sed -i 's/25/50/' src/lib/pagination.js" }],
      ),
      result("4"),
      result("5", true),
      result("6"),
      assistant(),
    ];
    const metrics = analyzeRun(entries, {
      dir: DIR,
      files: FILES,
      // From `git status`: README.md was changed although its edit call failed.
      changedFiles: ["README.md", "src/config/cache.js", "src/lib/pagination.js"],
    });

    expect(metrics).toMatchObject({
      viewedViaRead: ["src/config/cache.js"],
      viewedViaBash: ["src/config/queue.js"],
      changedViaTool: ["src/config/cache.js"],
      changedViaBash: ["README.md", "src/lib/pagination.js"],
      editErrors: 1,
      bashInPlaceCalls: 1,
      turns: 3,
      maxParallelCalls: 3,
      tokens: 348,
      stopReason: "stop",
    });
  });
});
