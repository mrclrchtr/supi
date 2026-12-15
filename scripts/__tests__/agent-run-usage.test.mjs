import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeReviewReplays,
  analyzeSessions,
  codemodeBashExecutions,
  commandCategories,
} from "../agent-run-usage.mjs";

const call = (id, name, args) => ({ type: "toolCall", id, name, arguments: args });
const assistant = (...calls) => ({
  type: "message",
  timestamp: "2026-12-01T10:00:00Z",
  message: { role: "assistant", content: calls },
});
const user = (text) => ({
  type: "message",
  timestamp: "2026-12-01T10:00:00Z",
  message: { role: "user", content: [{ type: "text", text }] },
});
const toolResult = (toolName, details, timestamp = "2026-12-01T10:00:00Z") => ({
  type: "message",
  timestamp,
  message: {
    role: "toolResult",
    toolName,
    details,
    timestamp: Date.parse(timestamp),
    content: [{ type: "text", text: "pnpm test" }],
  },
});
const checkpoint = (id, profileId, entries, extra = {}) => ({
  checkpointId: id,
  profileId,
  entries,
  ...extra,
});
const criticCheckpoint = (id, entries, timestamp = "2026-12-01T10:00:00Z") => ({
  type: "custom",
  customType: "supi-plan-critic-checkpoint",
  timestamp,
  data: { version: 1, checkpointId: id, parentCheckpointId: null, entries, leafId: null },
});

describe("usage CLI", () => {
  it("reports only saved calls in the window and omits command arguments", ({ onTestFinished }) => {
    const dir = mkdtempSync(join(tmpdir(), "agent-usage-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const output = join(dir, "report.json");
    const rows = ["2025-01-01", "2025-01-02", "2025-01-03"].map((day) =>
      criticCheckpoint(
        day,
        [assistant(call(day, "bash", { command: "pnpm test private-name" }))],
        day,
      ),
    );
    writeFileSync(join(dir, "session.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n"));
    const result = spawnSync(
      process.execPath,
      [
        "scripts/agent-run-usage.mjs",
        "--sessions-dir",
        dir,
        "--audits-dir",
        dir,
        "--since",
        "2025-01-02",
        "--until",
        "2025-01-03",
        "--output",
        output,
      ],
      { encoding: "utf8" },
    );
    expect(result.status, result.stderr).toBe(0);
    const json = readFileSync(output, "utf8");
    expect(JSON.parse(json).planCritic.summary.calls.test).toBe(1);
    expect(json + result.stdout).not.toContain("private-name");
  });

  it("rejects invalid dates before scanning", () => {
    const result = spawnSync(
      process.execPath,
      ["scripts/agent-run-usage.mjs", "--since", "not-a-date"],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Invalid --since");
  });
});

describe("session usage", () => {
  it("deduplicates Agent Run checkpoints across agent_run, agent_result, and sessions", () => {
    const generalEntries = [
      assistant(call("c1", "bash", { command: "pnpm test" }), call("c2", "read", { path: "a.ts" })),
    ];
    const exploreEntries = [assistant(call("c3", "bash", { command: "git status --short" }))];
    const taskRun = {
      taskId: "task",
      profileId: "general",
      status: "completed",
      checkpoint: checkpoint("cp-general", "general", generalEntries),
    };
    const duplicateTask = {
      taskId: "task",
      profileId: "general",
      status: "completed",
      checkpoint: checkpoint("cp-general", "general", generalEntries),
    };
    const exploreTask = {
      taskId: "explore-task",
      profileId: "explore",
      status: "completed",
      checkpoint: checkpoint("cp-explore", "explore", exploreEntries),
    };

    const result = analyzeSessions([
      [
        user("run pnpm test"),
        toolResult("agent_result", { kind: "review-batch", tasks: [taskRun] }),
        toolResult("agent_run", { batchId: "b1", tasks: [taskRun] }),
        toolResult("agent_result", { batchId: "b1", tasks: [duplicateTask] }),
        toolResult("agent_result", {
          batchId: "b1",
          tasks: [{ taskId: "task", profileId: "general", status: "completed" }],
        }),
        toolResult("agent_run", {
          batchId: "b2",
          tasks: [{ taskId: "queued", profileId: "full", status: "starting" }],
        }),
        toolResult("agent_result", {
          batchId: "b3",
          tasks: [{ taskId: "lost", profileId: "explore", status: "failed" }],
        }),
        criticCheckpoint("cp-critic", [
          assistant(call("c4", "bash", { command: "pnpm typecheck" })),
        ]),
      ],
      [
        toolResult("agent_result", { batchId: "b1", tasks: [duplicateTask, exploreTask] }),
        criticCheckpoint("cp-critic", [assistant(call("c5", "bash", { command: "pnpm test" }))]),
      ],
    ]);

    expect(result.agentRuns.profiles.general.runs).toBe(1);
    expect(result.agentRuns.profiles.general.tools).toEqual({ bash: 1, read: 1 });
    expect(result.agentRuns.profiles.general.calls.test).toBe(1);
    expect(result.agentRuns.profiles.explore.runs).toBe(1);
    expect(result.agentRuns.profiles.full).toBeUndefined();
    expect(result.agentRuns.coverage).toMatchObject({
      taskRows: 7,
      checkpointOccurrences: 4,
      duplicateCheckpoints: 2,
      invalidCheckpoints: 0,
      progressRows: 1,
      repeatedResultRows: 1,
      missingCheckpointRows: 1,
    });

    expect(result.planCritic.summary.runs).toBe(1);
    expect(result.planCritic.summary.tools).toEqual({ bash: 1 });
    expect(result.planCritic.summary.calls.typecheck).toBe(1);
    expect(result.planCritic.coverage).toMatchObject({
      checkpointEntries: 2,
      duplicateCheckpoints: 1,
      invalidCheckpoints: 0,
    });
    expect(result.agentRuns.profiles["plan-critic"]).toBeUndefined();
    expect(result.sessionsWithRuns).toBe(2);
  });

  it("counts Plan Critic checkpoints separately and keeps invalid checkpoints in coverage", () => {
    const result = analyzeSessions([
      [
        criticCheckpoint("cp-critic", [assistant(call("c1", "bash", { command: "git status" }))]),
        {
          type: "custom",
          customType: "supi-plan-critic-checkpoint",
          timestamp: "2026-12-01T10:00:00Z",
          data: { checkpointId: "broken", entries: [] },
        },
        toolResult("agent_run", {
          batchId: "b1",
          tasks: [
            { taskId: "t", profileId: "full", checkpoint: { checkpointId: "bad", entries: [] } },
          ],
        }),
      ],
    ]);

    expect(result.agentRuns.profiles).toEqual({});
    expect(result.agentRuns.coverage.invalidCheckpoints).toBe(1);
    expect(result.planCritic.summary.runs).toBe(1);
    expect(result.planCritic.coverage.invalidCheckpoints).toBe(1);
  });
});

describe("command detection", () => {
  it("classifies executed shell commands and ignores references", () => {
    const cases = [
      ["pnpm test -- --watch", ["test"]],
      ["bun run typecheck:prepared:ai", ["typecheck"]],
      ["cd app && pnpm build", ["build"]],
      ["node --test test/a.test.mjs", ["test"]],
      ["pnpm test; pnpm typecheck && pnpm build", ["test", "typecheck", "build"]],
      ["make test", ["test"]],
      ['echo "pnpm test"', []],
      ['rg -n "vitest|pnpm test" src', []],
      ['git commit -m "run tests"', []],
      ["cat > script.sh <<'EOF'\npnpm test\nEOF", []],
      ["python3 - <<'EOF'\nprint(\"vitest\")\nEOF", []],
      ["echo hi | grep test", []],
      ["docker build .", []],
    ];
    for (const [command, expected] of cases) {
      expect(commandCategories(command), command).toEqual(expected);
    }
  });

  it("extracts literal codemode bash executions without counting strings or variables", () => {
    const literal = codemodeBashExecutions(
      'const r = await tools.bash({ command: "pnpm test", timeout: 10 }); text(r.output);',
    );
    expect(literal).toHaveLength(1);
    expect(literal[0]).toMatchObject({ unresolved: false, dynamic: false });
    expect(commandCategories(literal[0].command)).toEqual(["test"]);

    const interpolationTemplate =
      "await tools.bash({ command: `cd $" + "{dir} && pnpm typecheck` });\n";
    const mixed = codemodeBashExecutions(
      'text("tools.bash({ command: \\"pnpm test\\" })"); // tools.bash({ command: "pnpm build" })\n' +
        interpolationTemplate +
        "await tools.bash({ command: command });",
    );
    expect(mixed).toHaveLength(2);
    expect(mixed[0]).toMatchObject({ unresolved: false, dynamic: true });
    expect(commandCategories(mixed[0].command)).toEqual(["typecheck"]);
    expect(mixed[1]).toMatchObject({ command: null, unresolved: true });
    const batch = codemodeBashExecutions(
      '["bun run test:app", "pnpm build"].map(async command => tools.bash({ command }))',
    );
    expect(batch.flatMap((item) => commandCategories(item.command))).toEqual(["test", "build"]);
  });

  it("counts repeated identical commands within one run, not across runs", () => {
    const task = (checkpointId, entries) => ({
      taskId: "task",
      profileId: "general",
      status: "completed",
      checkpoint: checkpoint(checkpointId, "general", entries),
    });
    const result = analyzeSessions([
      [
        toolResult("agent_run", {
          batchId: "b1",
          tasks: [
            task("cp1", [
              assistant(
                call("a1", "bash", { command: "git status --short" }),
                call("a2", "bash", { command: "git status --short" }),
                call("a3", "bash", { command: "pnpm test" }),
                call("a4", "bash", { command: "pnpm test" }),
                call("a5", "codemode", {
                  code: 'await tools.bash({ command: "pnpm build" }); await tools.bash({ command: "pnpm build" });',
                }),
              ),
              user("run pnpm test"),
            ]),
          ],
        }),
      ],
      [
        toolResult("agent_result", {
          batchId: "b2",
          tasks: [task("cp2", [assistant(call("b1", "bash", { command: "pnpm test" }))])],
        }),
      ],
    ]);

    expect(result.agentRuns.profiles.general.runs).toBe(2);
    expect(result.agentRuns.profiles.general.calls).toEqual({ test: 3, typecheck: 0, build: 2 });
    expect(result.agentRuns.profiles.general.runsWith).toEqual({ test: 2, typecheck: 0, build: 1 });
    expect(result.agentRuns.profiles.general.repeated).toEqual({
      extraCalls: 3,
      runsWithRepeated: 1,
    });
    expect(result.agentRuns.profiles.general.tools).toEqual({ bash: 5, codemode: 1 });
  });
});

describe("reviewer replay usage", () => {
  it("deduplicates replay artifacts, filters by creation time, and reports coverage", () => {
    const record = (artifactId, createdAt, messages) => ({
      format: "supi-review-audit/v1",
      artifactId,
      createdAt,
      messages,
    });
    const messages = [
      {
        role: "assistant",
        content: [
          call("r1", "bash", { command: "pnpm test" }),
          call("r2", "read", { path: "a.ts" }),
        ],
      },
    ];
    const result = analyzeReviewReplays(
      [
        record("audit-1", "2026-12-01T10:00:00Z", messages),
        record("audit-1", "2026-12-01T10:05:00Z", messages),
        record("audit-2", "2026-12-02T10:00:00Z", messages),
        record("audit-old", "2026-11-01T10:00:00Z", messages),
        { format: "other", artifactId: "bad" },
        null,
      ],
      { since: Date.parse("2026-12-01T00:00:00Z"), until: Date.parse("2026-12-02T00:00:00Z") },
    );

    expect(result.summary.runs).toBe(1);
    expect(result.summary.tools).toEqual({ bash: 1, read: 1 });
    expect(result.summary.calls.test).toBe(1);
    expect(result.coverage).toMatchObject({
      records: 6,
      invalidRecords: 2,
      duplicatesSkipped: 1,
      outsideWindow: 2,
      withoutMessages: 0,
    });
  });
});
