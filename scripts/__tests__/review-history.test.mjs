import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { reviewHistory } from "../review-history.mjs";

function report(day, changes = {}) {
  const task = { id: "private-id", profile: "states", mode: "change" };
  return {
    type: "message",
    timestamp: `2026-01-${String(day).padStart(2, "0")}T12:00:00Z`,
    message: {
      role: "toolResult",
      toolName: "review_run",
      toolCallId: `call-${day}`,
      details: {
        kind: "review-batch",
        snapshot: { diffHash: `diff-${day}` },
        review: { tasks: [task] },
        results: [
          {
            taskId: task.id,
            status: "completed",
            mode: "change",
            findings: [{ title: "private-title" }],
            checkpoint: { assignment: { repositoryRoot: "/private/project-wt2" } },
            usage: { totalTokens: day, cost: { total: 0, totalFromProvider: false } },
            ...changes,
          },
        ],
      },
    },
  };
}

it("counts only new requests on the active continuation branch, keeping missing usage unknown", () => {
  const dir = mkdtempSync(join(tmpdir(), "retention-"));
  try {
    const request = (id, parentId, timestamp, cacheRead) => ({
      type: "message",
      id,
      parentId,
      message: {
        role: "assistant",
        timestamp,
        content: [],
        provider: "example",
        usage: { totalTokens: 200, cacheRead, cacheWrite: 0 },
      },
    });
    const entries = [request("a", null, 1000, 100)];
    const parent = { checkpointId: "parent", entries, leafId: "a" };
    const child = {
      checkpointId: "child",
      parentCheckpointId: "empty",
      leafId: "d",
      entries: [
        request("other", "a", 2000, 199),
        request("b", "a", 4000, 0),
        request("c", "b", 5000, 130),
        request("d", "c", 6000, 10),
      ],
    };
    child.entries.at(-1).message.usage.cacheWrite = 50;
    child.entries[1].message.content = [
      { type: "toolCall", name: "read", id: "file", arguments: { path: "catalog.mjs" } },
    ];
    child.entries.splice(2, 0, {
      type: "message",
      id: "read",
      parentId: "b",
      message: {
        role: "toolResult",
        toolName: "read",
        toolCallId: "file",
        isError: false,
        content: [{ type: "text", text: "é".repeat(100) }],
      },
    });
    child.entries[3].parentId = "read";
    const empty = {
      checkpointId: "empty",
      parentCheckpointId: "parent",
      entries: [],
      leafId: "a",
      result: { outcome: "full_review_required" },
    };
    const omitted = report(2, { checkpoint: undefined });
    const recovered = report(3, { checkpoint: child });
    for (const delivery of [omitted, recovered]) {
      delivery.message.toolName = "agent_result";
      Object.assign(delivery.message.details, {
        complete: true,
        batchId: "batch",
        executionId: "example",
      });
    }
    recovered.message.details.snapshot.changes = [{ path: "catalog.mjs" }];
    const resumed = report(2, {
      checkpoint: { ...child, checkpointId: "retry" },
      resumedFrom: "attempt",
    });
    const link = report(1, { checkpoint: empty, assessment: "verification" });
    link.message.toolCallId = "other";
    writeFileSync(
      join(dir, "session.jsonl"),
      [report(1, { checkpoint: parent }), link, omitted, recovered, resumed]
        .map((entry) => JSON.stringify(entry))
        .join("\n"),
    );
    const run = spawnSync(
      process.execPath,
      [
        "scripts/review-history.mjs",
        "--sessions-dir",
        dir,
        "--audits-dir",
        dir,
        "--benchmark",
        "all",
        "--since",
        "2026-01-02",
        "--until",
        "2026-01-03",
        "--retention",
      ],
      { encoding: "utf8" },
    );
    expect(run.status, run.stderr).toBe(0);
    const { groups, retention } = JSON.parse(run.stdout);
    expect(groups).toHaveLength(2);
    expect(groups).toContainEqual(
      expect.objectContaining({ round: "continue", provider: "example", resumed: false }),
    );
    expect(retention.find((row) => row.resumed)).toMatchObject({ missing: "resumed" });
    expect(retention.filter((row) => !row.resumed)).toMatchObject([
      {
        round: "continue",
        changedReadBytes: 200,
        gapMs: 3000,
        previousTokens: 200,
        first: { cacheRead: null, zeroOrMissingRead: true, cacheWrite: null },
        later: { cacheRead: 140, input: null, cacheWrite: null },
      },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("separates repeated reads within and across axes without joining unrelated reviews", () => {
  const dir = mkdtempSync(join(tmpdir(), "overlap-"));
  try {
    const entries = [];
    for (const day of [1, 2]) {
      const delivery = report(day);
      const { details } = delivery.message;
      const original = details.results[0];
      details.results = [];
      details.review.tasks = [];
      for (const profile of ["standards", "spec", "states"]) {
        const artifactId = `private-${day}-${profile}`;
        details.review.tasks.push({ id: profile, profile });
        details.results.push({
          ...original,
          taskId: profile,
          packetHash: "hash",
          audit: { artifactId },
        });
        if (profile === "states") continue;
        const offsets = profile === "standards" ? [1, 1] : [1, 2];
        const messages = offsets.flatMap((offset, i) => [
          {
            role: "assistant",
            content: [
              {
                type: "toolCall",
                id: `${i}`,
                name: "read",
                arguments: { path: "private.ts", offset },
              },
            ],
          },
          {
            role: "toolResult",
            toolName: "read",
            toolCallId: `${i}`,
            isError: false,
            content: [
              { type: "text", text: `${"a".repeat(50)}\n${(offset === 1 ? "a" : "b").repeat(50)}` },
            ],
          },
        ]);
        writeFileSync(
          join(dir, `${artifactId}.json`),
          JSON.stringify({
            format: "supi-review-audit/v1",
            artifactId,
            createdAt: delivery.timestamp,
            task: { id: profile },
            packetHash: "hash",
            messages,
          }),
        );
      }
      const debug = {
        type: "custom",
        customType: "supi-debug-event",
        data: {
          source: "supi-review",
          category: "review-task",
          data: {
            taskId: "spec",
            mode: "change",
            status: "completed",
            usage: { total: day },
            instructionFileUsage: { indexed: 2, reached: 1 },
          },
        },
      };
      entries.push(debug, delivery, delivery);
      if (day === 2) entries.push(debug);
    }
    writeFileSync(
      join(dir, "session.jsonl"),
      entries.map((entry) => JSON.stringify(entry)).join("\n"),
    );
    const run = () =>
      spawnSync(
        process.execPath,
        [
          "scripts/review-history.mjs",
          "--sessions-dir",
          dir,
          "--audits-dir",
          dir,
          "--benchmark",
          "all",
          "--overlap",
          "--since",
          "2026-01-01",
          "--until",
          "2026-02-01",
        ],
        { encoding: "utf8" },
      );
    const result = run();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toEqual(run().stdout);
    expect(result.stdout).not.toContain("private");
    const { groups, overlap } = JSON.parse(result.stdout);
    expect(groups.find((group) => group.profile === "spec").instructions).toMatchObject({
      observed: 1,
      missing: 1,
      indexed: 2,
      reached: 1,
    });
    expect(overlap).toMatchObject({
      reviews: 2,
      tasks: 6,
      missingReplays: 2,
      source: {
        characters: { total: 808, sameAxis: 202, acrossAxes: 202 },
        lines: { total: 16, sameAxis: 6, acrossAxes: 4 },
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("benchmarks mixed axes once per collection and distinguishes missing replays from zero calls", () => {
  const dir = mkdtempSync(join(tmpdir(), "benchmark-"));
  try {
    const delivery = report(2, {
      modelId: "vendor/model",
      audit: { artifactId: "private-a" },
      packetHash: "hash",
      usage: { totalTokens: 140, input: 20, cacheRead: 100, cacheWrite: 10, output: 10 },
    });
    const { message } = delivery;
    message.toolName = "agent_result";
    message.content = [{ type: "text", text: "ä!" }];
    const { details } = message;
    Object.assign(details, { complete: true, batchId: "private-b", executionId: "private-e" });
    details.review.tasks.push({ id: "second", profile: "spec" });
    details.results.push({
      taskId: "second",
      status: "timeout",
      modelId: "vendor/model",
      audit: { artifactId: "missing" },
    });
    const pilot = {
      type: "custom",
      customType: "supi-review-pilot",
      data: {
        version: 1,
        kind: "review-completion",
        executionId: "private-e",
        durationMs: 120,
        tasks: [{ taskId: "private-id", durationMs: 90 }],
      },
    };
    const entries = [report(1), pilot, delivery, delivery];
    writeFileSync(
      join(dir, "session.jsonl"),
      entries.map((entry) => JSON.stringify(entry)).join("\n"),
    );
    writeFileSync(
      join(dir, "audit.json"),
      JSON.stringify({
        format: "supi-review-audit/v1",
        artifactId: "private-a",
        createdAt: delivery.timestamp,
        task: { id: "private-id" },
        packetHash: "hash",
        messages: [{ role: "assistant", content: [{ type: "toolCall", name: "private-tool" }] }],
      }),
    );
    const cohort = join(dir, "cohort.txt");
    const run = (selection = cohort) =>
      spawnSync(
        process.execPath,
        [
          "scripts/review-history.mjs",
          "--sessions-dir",
          dir,
          "--audits-dir",
          dir,
          "--benchmark",
          selection,
          "--since",
          "2026-01-01",
          "--until",
          "2026-02-01",
        ],
        { encoding: "utf8" },
      );
    const id = reviewHistory(dir).reviews.at(-1).id;
    expect(JSON.parse(run("all").stdout).ids).toContain(id);
    writeFileSync(cohort, "invalid");
    expect(run().stderr).toContain("Expected delivery IDs");
    writeFileSync(cohort, `${id}\n${id}\n0000000000000000\n`);
    const result = run();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toEqual(run().stdout);
    expect(result.stdout).not.toContain("private");
    expect(JSON.parse(result.stdout)).toMatchObject({
      unmatched: 1,
      deliveries: 1,
      resultBytes: { samples: 1, total: 3 },
      batchMs: { median: 120 },
      groups: expect.arrayContaining([
        expect.objectContaining({
          profile: "states",
          modelId: "vendor/model",
          toolCalls: expect.objectContaining({ total: 1 }),
          durationMs: expect.objectContaining({ p90: 90 }),
          tokensWithoutCacheReads: expect.objectContaining({ total: 40 }),
        }),
        expect.objectContaining({
          profile: "spec",
          timeout: 1,
          missingReplays: 1,
          toolCalls: expect.objectContaining({ total: null }),
          durationMs: expect.objectContaining({ missing: 1 }),
        }),
      ]),
    });
    for (const [taskId, packetHash] of [
      ["different", "hash"],
      ["private-id", "different"],
    ]) {
      writeFileSync(
        join(dir, "audit.json"),
        JSON.stringify({
          format: "supi-review-audit/v1",
          artifactId: "private-a",
          createdAt: delivery.timestamp,
          task: { id: taskId },
          packetHash,
          messages: [{ role: "assistant", content: [] }],
        }),
      );
      const states = JSON.parse(run().stdout).groups.find((group) => group.profile === "states");
      expect(states).toMatchObject({ missingReplays: 1, toolCalls: { samples: 0 } });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function history(entries, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "review-history-"));
  try {
    writeFileSync(
      join(dir, "session.jsonl"),
      entries.map((entry) => JSON.stringify(entry)).join("\n"),
    );
    return reviewHistory(dir, options);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("counts a collected background review once, excluding partial and repeated reads without exposing content", () => {
  const collected = report(2);
  collected.message.toolName = "agent_result";
  Object.assign(collected.message.details, { batchId: "batch", complete: true });
  const partial = structuredClone(collected);
  partial.message.details.complete = false;
  partial.message.details.results[0].usage.totalTokens = 900;
  const repeat = structuredClone(collected);
  repeat.message.toolCallId = "repeat";
  const result = history([report(1), partial, collected, repeat]);
  expect(result.reviews.map((row) => row.delivery)).toEqual(["foreground", "background"]);
  expect(result.tokens).toMatchObject({ total: 3, median: 1.5 });
  expect(result.cost.samples).toBe(0);
  expect(result.findings).toBe(2);
  expect(JSON.stringify(result)).not.toContain("private");
});

it("keeps expensive tasks in the total and flags them without treating missing usage as zero", () => {
  const entries = [1, 2, 3, 4, 5, 6, 30].map((day) => report(day));
  entries.push(report(31, { usage: undefined }));
  expect(history(entries).tokens).toEqual({
    samples: 7,
    total: 51,
    median: 4,
    max: 30,
    highOutliers: [30],
  });
});

it("filters by checkout family, delivery window and profile, separating continuations and verification", () => {
  const followUp = report(3, { usage: { totalTokens: 10, cost: { total: 0.25 } } });
  followUp.message.details.results[0].checkpoint.parentCheckpointId = "parent";
  const other = report(4);
  other.message.details.results[0].checkpoint.assignment.repositoryRoot = "/other/project";
  const spec = report(5);
  spec.message.details.review.tasks[0].profile = "spec";
  const result = history(
    [
      report(1),
      report(2, { usage: { totalTokens: 10, cost: { total: 0.1, unpricedItems: 1 } } }),
      followUp,
      other,
      spec,
      report(6, { assessment: "verification" }),
      report(7),
    ],
    {
      repo: "/private/project",
      profile: "states",
      since: Date.parse("2026-01-02T12:00Z"),
      until: Date.parse("2026-01-07T12:00Z"),
    },
  );
  expect(result.reviews.flatMap((row) => row.tasks.map((task) => task.round))).toEqual([
    "initial",
    "continue",
    "verify",
  ]);
  expect(result.cost).toMatchObject({ samples: 1, total: 0.25 });
});

it("samples a custom change profile using the available sibling checkpoint in a mixed review", () => {
  const mixed = report(1);
  const { review, results } = mixed.message.details;
  review.tasks[0].profile = "private-profile";
  review.tasks.unshift({ id: "audit", mode: "state" });
  results.unshift({ taskId: "audit", status: "completed", mode: "state", findings: [] });
  const entries = [{ type: "session", cwd: "/private/project/sub" }, mixed];
  const options = { repo: "/private/project", sample: 1 };
  const selected = history(entries, { ...options, profile: "private-profile" });
  expect(selected.findings).toBe(1);
  expect(JSON.stringify(selected)).not.toContain("private-profile");
  expect(history(entries, { ...options, profile: "states" }).findings).toBeNull();
});

it.each([
  [["--benchmark", "all"], "--benchmark requires"],
  [
    ["--benchmark", "all", "--since", "2026-01-01", "--until", "2026-02-01", "--sample", "1"],
    "--benchmark requires",
  ],
  [["--sample", "0"], "--sample must"],
  [["--since", "2026-03-01", "--until", "2026-02-01"], "--since must"],
  [["--profile", ""], "--profile must"],
])("rejects invalid CLI options %j before scanning sessions", (args, reason) => {
  const run = spawnSync(process.execPath, ["scripts/review-history.mjs", ...args], {
    encoding: "utf8",
    env: { ...process.env, PI_CODING_AGENT_SESSION_DIR: "missing-sessions" },
  });
  expect(run.status).toBe(1);
  expect(run.stderr).toContain(reason);
});

it("samples distinct initial changes over elapsed time, not by finding count or session density", () => {
  const duplicate = report(16);
  duplicate.message.details.snapshot.diffHash = "diff-1";
  const entries = [
    report(31),
    report(1),
    report(2),
    report(3),
    duplicate,
    report(15, { findings: [] }),
    report(17, { assessment: "verification" }),
  ];
  const result = history(entries, { sample: 3 });
  expect(result.reviews.map((row) => row.tasks[0].tokens)).toEqual([1, 15, 31]);
  expect(result.findings).toBe(2);
  expect(result.tokens).toMatchObject({ median: 15, max: 31, total: 47 });
  expect(history(entries.reverse(), { sample: 3 })).toEqual(result);
});
