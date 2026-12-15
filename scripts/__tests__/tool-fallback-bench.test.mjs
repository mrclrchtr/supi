import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  analyzeRun,
  classifyBashCommand,
  countListedCommands,
} from "../tool-fallback-bench/analyze.mjs";
import { commitBase, createFixture, FIXTURE, git } from "../tool-fallback-bench/fixture.mjs";
import { compareWithExpected, expectedChanges } from "../tool-fallback-bench/outcome.mjs";
import { compareWithControl, renderErrors, scoreRows } from "../tool-fallback-bench/report.mjs";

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
    expect(classify("python3 - <<'PY'\nopen('README.md').read()\nPY").script).toBe(true);
    expect(classify("node --check src/lib/pagination.js").script).toBe(false);
    // A word of an inline awk program is not a valid glob.
    expect(classify("awk '{for(i=1;i<=NF;i++) n[$i]++} END{print n[1]}' README.md").viewed).toEqual(
      [],
    );
  });
});

describe("countListedCommands", () => {
  it("counts independent commands and skips separators, cd, loops, quotes, and heredocs", () => {
    expect(
      countListedCommands('echo "== v"; jq .version package.json\nls locales | wc -l && wc -l x'),
    ).toBe(3);
    expect(countListedCommands("cd lib && rg -n foo . | head")).toBe(1);
    expect(countListedCommands('for f in a b; do wc -l "$f"; done')).toBe(1);
    expect(countListedCommands("awk '{a; b; c}' f || true")).toBe(1);
    expect(countListedCommands("python3 - <<'PY'\nx = 1; y = 2\nPY")).toBe(1);
  });
});

describe("analyzeRun", () => {
  it("does not mistake stack locations for provider status codes", () => {
    const message = {
      role: "assistant",
      stopReason: "error",
      errorMessage: "at a.js:401:12\nat b.js:429:7",
    };
    const run = analyzeRun([{ type: "message", message }], {
      dir: DIR,
      files: FILES,
      changedFiles: [],
    });
    expect(run.providerFailure).toBeUndefined();
  });

  const assistant = (...calls) => ({
    type: "message",
    message: {
      role: "assistant",
      stopReason: calls.length > 0 ? "toolUse" : "stop",
      content: calls.map(([id, name, args]) => ({ type: "toolCall", id, name, arguments: args })),
      usage: { input: 1, output: 10, cacheRead: 100, cacheWrite: 5, cost: { total: 0.01 } },
    },
  });
  const result = (toolCallId, isError = false, text = "") => ({
    type: "message",
    message: { role: "toolResult", toolCallId, isError, content: [{ type: "text", text }] },
  });

  it("counts repeated errors separately from affected runs, even after recovery", () => {
    const error =
      'Error: models.classify() context.questions.bug is a "bool" question, so criteria must be { true: string, false: string }';
    const run = analyzeRun(
      [
        assistant(["1", "codemode", {}]),
        result("1", true, error),
        assistant(["2", "codemode", {}]),
        result("2", true, error),
        assistant(["3", "bash", { command: "false" }]),
        result("3", true, "HTTP 429"),
        assistant(),
      ],
      { dir: DIR, files: FILES, changedFiles: [] },
    );
    expect(run.providerFailure).toBeUndefined();
    const report = renderErrors([
      { ...run, variant: "a" },
      { ...run, variant: "a" },
      { ...run, variant: "b" },
    ]);
    expect(report).toContain("| a | Invalid bool criteria | 2 | 4 |");
    expect(report).toContain("| b | bash failure | 1 | 1 |");
  });

  it("splits views and changes between Pi's file tools and bash", () => {
    const entries = [
      assistant(
        ["1", "read", { path: `${DIR}/src/config/cache.js` }],
        ["2", "bash", { command: "cat src/config/queue.js" }],
        // A blocked or failed bash call printed nothing the analysis can rely on.
        ["3", "bash", { command: "cat src/config/database.js" }],
      ),
      result("1", false, "x".repeat(40)),
      result("2", false, "x".repeat(900)),
      result("3", true, "x".repeat(60)),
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
      resultChars: 1000,
      maxResultChars: 900,
      stopReason: "stop",
    });
  });

  it("counts scripts that fail on a model-only tool, the scripts after, and direct calls", () => {
    const entries = [
      assistant(["1", "codemode", { code: "await tools.issue_get({ number: 1 })" }]),
      // An unknown tool of another kind fails too, but is not model-only.
      result("1", true, "TypeError: tools.issue_lookup does not exist. ALL_TOOLS lists every tool"),
      assistant(["2", "codemode", { code: 'await tools["ask_user"]({ questions })' }]),
      result("2", true, "TypeError: tools.ask_user does not exist. ALL_TOOLS lists every tool"),
      assistant(["3", "codemode", { code: "return searchTools('ask')" }]),
      result("3"),
      assistant(["4", "ask_user", { questions: [] }]),
      result("4"),
      assistant(),
    ];
    const metrics = analyzeRun(entries, { dir: DIR, files: FILES, changedFiles: [] });

    expect(metrics).toMatchObject({
      modelOnlyScripts: 1,
      modelOnlyScriptErrors: 1,
      scriptsAfterModelOnlyError: 1,
      modelOnlyDirectCalls: 1,
    });
  });
});

it("stops dispatch on provider errors and resumes only failed and missing jobs", ({
  onTestFinished,
}) => {
  const out = mkdtempSync(join(tmpdir(), "tfb-resume-"));
  onTestFinished(() => rmSync(out, { recursive: true, force: true }));
  const template = join(out, FIXTURE.commit);
  mkdirSync(template);
  writeFileSync(join(template, "a.txt"), "fixture");
  commitBase(template);
  const pi = join(out, "pi.mjs");
  writeFileSync(
    pi,
    `#!/usr/bin/env node
import { writeFileSync, appendFileSync, readFileSync } from "node:fs";
if (process.argv.includes("--version")) { console.log("1.0.0"); process.exit(); }
const log = import.meta.filename + ".calls";
appendFileSync(log, "x");
const n = readFileSync(log).length;
if (n === 3) { console.error("HTTP 401 Unauthorized"); process.exit(1); }
const message = {role:"assistant", content:[], stopReason:"stop"};
if (n === 2) Object.assign(message, {stopReason:"error", errorMessage:"upstream response (status 429)"});
writeFileSync(process.argv[process.argv.indexOf("--session-dir")+1]+"/test.jsonl", JSON.stringify({type:"message", message}));
`,
    { mode: 0o755 },
  );
  const run = (...args) =>
    spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, "../tool-fallback-bench/run.mjs"),
        "--model",
        "fake/test",
        "--pi",
        pi,
        "--fixture-cache",
        out,
        "--out",
        out,
        "--tasks",
        "tracker-classify-real",
        "--variants",
        "baseline",
        "--repeat",
        "4",
        "--concurrency",
        "1",
        ...args,
      ],
      { encoding: "utf8" },
    );
  const first = run();
  expect(first.status).toBe(1);
  expect(first.stderr).toContain("--resume");
  expect(first.stdout).toContain("Rate limit");
  expect(first.stdout).toContain("Authentication");
  expect(readFileSync(`${pi}.calls`, "utf8")).toBe("xxx");
  const mismatch = run("--resume", "--thinking", "high");
  expect(mismatch.status).toBe(1);
  expect(mismatch.stderr).toContain("Cannot resume: benchmark configuration changed");
  expect(readFileSync(`${pi}.calls`, "utf8")).toBe("xxx");
  const resumed = run("--resume");
  expect(resumed.status, resumed.stderr).toBe(0);
  expect(resumed.stdout).toContain("| tracker-classify-real | baseline | 4 |");
  expect(resumed.stdout).not.toContain("Rate limit");

  // A later invocation must re-measure old sessions without dispatching completed jobs again.
  const firstRecord = JSON.parse(readFileSync(join(out, "results.jsonl"), "utf8").split("\n")[0]);
  writeFileSync(
    firstRecord.session,
    JSON.stringify({
      type: "message",
      message: { role: "assistant", content: [], stopReason: "error", errorMessage: "HTTP 429" },
    }),
  );
  const complete = run("--resume");
  expect(complete.status, complete.stderr).toBe(0);
  expect(complete.stdout).toContain("Rate limit");
  expect(readFileSync(`${pi}.calls`, "utf8")).toBe("xxxxxx");
});

describe("compareWithExpected", () => {
  const dirs = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A repository with two files that share a line, and a task that changes it in one of them. */
  function setup() {
    const template = mkdtempSync(join(tmpdir(), "tfb-test-"));
    dirs.push(template);
    writeFileSync(join(template, "a.txt"), "limit = 2\nname = a\n");
    writeFileSync(join(template, "b.txt"), "limit = 2\nname = b\n");
    commitBase(template);
    const edit = (dir, path, from, to) =>
      writeFileSync(join(dir, path), readFileSync(join(dir, path), "utf8").replace(from, to));
    const task = { solve: (dir) => edit(dir, "a.txt", "limit = 2", "limit = 4") };
    const expected = expectedChanges(task, template);
    const run = (change) => {
      const dir = mkdtempSync(join(tmpdir(), "tfb-test-run-"));
      dirs.push(dir);
      git(template, "clone", "--quiet", template, dir);
      git(dir, "tag", "--force", "bench-base", "HEAD");
      change(dir);
      return compareWithExpected(dir, expected);
    };
    return { edit, run };
  }

  it("accepts the reference change, also when the run committed it", () => {
    const { edit, run } = setup();
    expect(run((dir) => edit(dir, "a.txt", "limit = 2", "limit = 4")).problems).toEqual([]);
    const committed = run((dir) => {
      edit(dir, "a.txt", "limit = 2", "limit = 4");
      git(dir, "commit", "--quiet", "--all", "--message", "done");
    });
    expect(committed).toMatchObject({ problems: [], changedFiles: ["a.txt"] });
  });

  it("fails a replacement that matched nothing, the wrong text, or too much", () => {
    const { edit, run } = setup();
    expect(run(() => {}).problems).toEqual(["not changed: a.txt"]);
    expect(run((dir) => edit(dir, "a.txt", "limit = 2", "limit = 5")).problems).toEqual([
      "differs from the reference: a.txt",
    ]);
    const tooMuch = run((dir) => {
      for (const path of ["a.txt", "b.txt"]) edit(dir, path, "limit = 2", "limit = 4");
    });
    expect(tooMuch.problems).toEqual(["changed unexpectedly: b.txt"]);
  });

  it("counts a task's generated material as part of the repository", () => {
    const template = mkdtempSync(join(tmpdir(), "tfb-test-"));
    const dir = join(mkdtempSync(join(tmpdir(), "tfb-test-run-")), "repo");
    dirs.push(template, dir);
    writeFileSync(join(template, "a.txt"), "name = a\n");
    commitBase(template);
    const task = { setup: (repo) => writeFileSync(join(repo, "big.log"), "line\n") };

    createFixture(dir, template, task.setup);

    // A view task changes nothing: the material is neither a change nor a stray file.
    expect(compareWithExpected(dir, expectedChanges(task, template))).toEqual({
      changedFiles: [],
      strayFiles: [],
      problems: [],
    });
  });

  it("reports a file the run left behind without failing the task", () => {
    const { edit, run } = setup();
    const outcome = run((dir) => {
      edit(dir, "a.txt", "limit = 2", "limit = 4");
      writeFileSync(join(dir, "fix.py"), "print()\n");
    });
    expect(outcome).toMatchObject({ problems: [], strayFiles: ["fix.py"] });
  });
});

describe("compareWithControl", () => {
  const run = (variant, index, toolCalls, success = true) => ({
    task: "t",
    variant,
    index,
    toolCalls,
    success,
    outputTokens: 0,
    tokens: 0,
    cost: 0,
    seconds: 0,
  });

  it("pairs a variant with the control run of the same batch and repetition only", () => {
    const rows = compareWithControl([
      run("baseline", "1-0", 2),
      run("baseline", "1-1", 4),
      run("rules", "1-0", 5),
      run("rules", "1-1", 9, false),
      // A later batch without a control run has nothing to be compared with.
      run("rules", "2-0", 100),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      variant: "rules",
      pairs: 2,
      "Tool calls": "+4.0 ± 1.0",
      "Solved, points": "-50 ± 50",
    });
  });
});

describe("scoreRows", () => {
  const run = (variant, index, f1, classifyScripts = 0) => ({
    task: "t",
    variant,
    index,
    classifyScripts,
    firstCallIsCodemode: classifyScripts > 0,
    score: { named: 10, precision: f1, recall: f1, f1 },
  });

  it("reports scored runs per variant and pairs the F1 difference with the control", () => {
    const rows = scoreRows([
      run("baseline", "1-0", 0.6),
      run("baseline", "1-1", 0.7),
      run("hint", "1-0", 0.8, 1),
      run("hint", "1-1", 0.8, 2),
      // No control run in this batch: counted in the means, not in the difference.
      run("hint", "2-0", 0.2),
      // Runs without a score and failed runs do not appear.
      { task: "u", variant: "hint", index: "1-0" },
      { ...run("hint", "1-2", 1), failure: "pi exited with 1" },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      variant: "baseline",
      runs: 2,
      classifyRuns: 0,
      difference: "–",
    });
    expect(rows[1]).toMatchObject({
      variant: "hint",
      runs: 3,
      classifyRuns: 2,
      scriptFirstRuns: 2,
      f1: "0.60 (0.20–0.80)",
      difference: "+0.15 ± 0.05",
    });
  });
});
