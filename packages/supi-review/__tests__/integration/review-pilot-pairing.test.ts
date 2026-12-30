import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { getTool, getTools } from "@mrclrchtr/supi-test-utils";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, expect, it, vi } from "vitest";
import { REVIEW_FEEDBACK_ENTRY_TYPE } from "../../src/feedback/records.ts";
import { readReviewPilotEntries, readReviewPilotReport } from "../../src/pilot/report.ts";
import { analyzeReviewPilotSessions } from "../../src/pilot/report-metrics.ts";
import {
  reviewHarness,
  submitReview,
  task,
  text,
  waitForReviewers,
} from "../helpers/background-review.ts";
import { git } from "../helpers/git.ts";
import { expectStructuredOutput, numberedFinding } from "../helpers/review-feedback.ts";
import { createReviewFollowUpHelpers } from "../helpers/review-follow-up.ts";
import { pilotRecords } from "../helpers/review-pilot.ts";
import { expectStructuredContent } from "../helpers/structured-result.ts";

const sdk = vi.hoisted(() => ({ createAgentSession: vi.fn(), createAgentSessionRuntime: vi.fn() }));
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-coding-agent")>()),
  ...sdk,
}));

vi.setConfig({ testTimeout: 30_000 });

let harness: BackgroundHarness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

async function setup(
  pilotEnabled = true,
  enabled = ["free"],
  review: Record<string, unknown> = {},
) {
  harness = await reviewHarness(
    sdk,
    {
      pilotEnabled,
      reviewerThinkingLevel: "low",
      additionalReviewerThinkingLevel: "medium",
      additionalReviewers: [
        { model: "test/free" },
        { model: "test/second" },
        { model: "disabled" },
        { model: "test/second", thinkingLevel: "high" },
      ],
      ...review,
    },
    { persistentParent: true },
  );
  const current = harness;
  const { cwd, model, modelRegistry } = current.ctx;
  if (!model) throw new Error("Missing test model");
  writeFileSync(
    join(cwd, ".pi/settings.json"),
    JSON.stringify({ enabledModels: enabled.map((id) => `test/${id}`) }),
  );
  modelRegistry.getAvailable = () => enabled.map((id) => ({ ...model, id }));
  const from = git(cwd, "rev-parse", "HEAD").trim();
  git(cwd, "commit", "-am", "change");
  const target = { committed: { from, to: git(cwd, "rev-parse", "HEAD").trim() } };
  return { current, target };
}

it("launches the same assignment in separately collectible batches linked to the primary", async () => {
  const { current, target } = await setup(true, ["free", "second"]);
  const start = await current.invoke("review_run", {
    target,
    tasks: [task("primary")],
    secondOpinions: {
      slots: [4, 1],
      instructions: "Look for missing safeguards.",
      sources: [{ path: "tracked.txt" }],
    },
  });
  const extras = start.details.secondOpinions as {
    slot: number;
    batchId: string;
    executionId: string;
  }[];
  expect(extras).toMatchObject([
    { slot: 4, status: "started" },
    { slot: 1, status: "started" },
  ]);
  expect(expectStructuredContent(getTool(current.pi, "review_run"), start)).toMatchObject({
    secondOpinions: extras.map(({ slot, batchId }) => ({ slot, batchId })),
  });
  await waitForReviewers(current, 3);
  const prompts = current.children.map((c) => c.session.prompt.mock.calls[0][0]);
  const opinions = prompts.filter((p) => p.includes("## Second opinion v1"));
  expect(opinions).toHaveLength(2);
  for (const prompt of opinions) {
    expect(prompt).toContain("## Change-specific context\nLook for missing safeguards.");
    expect(prompt).toContain("tracked.txt");
  }
  expect(prompts.filter((p) => p.includes("Look for missing safeguards."))).toEqual(opinions);
  const starts = pilotRecords(current.manager.getBranch()).filter((r) => r.kind === "review-start");
  expect(starts[0]).toMatchObject({ selectedSlots: [4, 1] });
  for (const extra of extras) {
    expect(starts).toContainEqual(
      expect.objectContaining({
        slot: extra.slot,
        executionId: extra.executionId,
        requestedPrimaryExecutionId: start.details.executionId,
      }),
    );
    expect(text(start)).toContain(extra.batchId);
  }
  await submitReview(sdk, current, "primary");
  const primary = await current.invoke("agent_result", {
    batchId: start.details.batchId,
    wait: true,
  });
  expect(text(primary)).toContain(String(start.details.executionId));
  for (const { batchId } of extras) {
    await current.invoke("agent_cancel", { batchId });
    expect((await current.invoke("agent_result", { batchId, wait: true })).details).toMatchObject({
      batchId,
    });
  }
});

it.each([true, false])(
  "retains the primary after slot preparation fails (abort: %s)",
  async (abort) => {
    const { current, target } = await setup(true, ["free", "second"]);
    const controller = new AbortController();
    Object.defineProperty(current.ctx, "signal", { value: controller.signal, configurable: true });
    const registry = current.ctx.modelRegistry;
    const available = registry.getAvailable;
    registry.getAvailable = () => {
      const models = available.call(registry);
      if (!pilotRecords(current.manager.getBranch()).some((r) => r.kind === "review-start"))
        return models;
      if (abort) controller.abort();
      return models.filter((m) => m.id !== "second");
    };
    const start = await current.invoke("review_run", {
      target,
      tasks: [task("primary")],
      secondOpinions: { slots: [4, 1], instructions: "Check edits." },
    });
    const output = expectStructuredContent(getTool(current.pi, "review_run"), start);
    expect(output.secondOpinions).toMatchObject([
      {
        slot: 4,
        status: abort ? "aborted" : "failed",
        reason: abort ? expect.stringMatching(/canceled/) : expect.stringMatching(/unavailable/),
      },
      { slot: 1, status: abort ? "aborted" : "started" },
    ]);
    if (abort)
      await current.pi.emit("agent_settled", { type: "agent_settled", aborted: true }, current.ctx);
    Object.defineProperty(current.ctx, "signal", { value: undefined });
    await waitForReviewers(current, abort ? 1 : 2);
    await submitReview(sdk, current, "primary");
    expect(
      text(await current.invoke("agent_result", { batchId: start.details.batchId, wait: true })),
    ).toContain(String(start.details.executionId));
  },
);

it.each([true, false])(
  "names the complete recovery command when a slot leaves its workspace (abort: %s)",
  async (abort) => {
    const scratch = mkdtempSync(join(tmpdir(), "supi-review-slot-"));
    const primaryReady = join(scratch, "primary");
    const slotReady = join(scratch, "slot");
    // The first bootstrap belongs to the primary; the slot's makes `git worktree remove` fail.
    const { current, target } = await setup(true, ["free"], {
      bootstrapCommand: `if [ ! -f '${primaryReady}' ]; then touch '${primaryReady}'; exit 0; fi; mkdir blocked && echo pinned > blocked/file.txt && chmod 555 blocked && touch '${slotReady}'; ${abort ? "exec sleep 30" : "exit 1"}`,
    });
    const controller = new AbortController();
    Object.defineProperty(current.ctx, "signal", { value: controller.signal, configurable: true });
    const pending = current.invoke("review_run", {
      target,
      tasks: [task("primary")],
      secondOpinions: { slots: [1], instructions: "Check edits." },
    });
    await vi.waitFor(() => expect(existsSync(slotReady)).toBe(true), { timeout: 10_000 });
    if (abort) controller.abort();
    const start = await pending;
    const [slot] = start.details.secondOpinions as { status: string; reason: string }[];
    const [, workspace, parent] =
      /Recovery: git -C '[^']+' worktree remove --force --force '([^']+)'; rm -rf '([^']+)'$/.exec(
        slot?.reason ?? "",
      ) ?? [];
    if (!workspace || !parent) throw new Error(`Missing recovery command in: ${slot?.reason}`);
    try {
      expect(slot?.status).toBe(abort ? "aborted" : "failed");
      expect(existsSync(workspace)).toBe(true);
      expect(text(start)).toContain(slot?.reason);
    } finally {
      chmodSync(join(workspace, "blocked"), 0o755);
      rmSync(parent, { recursive: true, force: true });
      rmSync(scratch, { recursive: true, force: true });
    }
  },
);

it("rejects an unavailable later slot before starting the primary", async () => {
  const { current, target } = await setup();
  await expect(
    current.invoke("review_run", {
      target,
      tasks: [task("primary")],
      secondOpinions: { slots: [1, 4], instructions: "Review the change." },
    }),
  ).rejects.toThrow(/slot 4.*unavailable/i);
  expect(pilotRecords(current.manager.getBranch())).toEqual([]);
});

it.each([true, false])(
  "persists one assessment submission per Review and credits only the exclusive cause (primary first: %s)",
  async (primaryFirst) => {
    const { current, target } = await setup(true, ["free", "second"]);
    const axes = ["standards", "spec", "states"];
    const primary = await current.invoke("review_run", {
      target,
      tasks: axes.map((id) => task(id)),
      selectedSlots: [1, 4],
    });
    const extra = (additionalReviewer: number, id: string) =>
      current.invoke("review_run", {
        target,
        tasks: [task(id)],
        additionalReviewer,
        primaryExecutionId: primary.details.executionId,
      });
    const duplicate = await extra(1, "duplicate");
    const exclusive = await extra(4, "exclusive");
    await waitForReviewers(current, 5);
    expect(
      pilotRecords(current.manager.getBranch()).filter((r) => r.kind === "review-start"),
    ).toMatchObject([
      { role: "primary", reviewer: { requestedThinkingLevel: "low" } },
      { slot: 1, reviewer: { requestedThinkingLevel: "medium" } },
      { slot: 4, reviewer: { requestedThinkingLevel: "high" } },
    ]);

    const duplicateOf = {
      executionId: (primaryFirst ? primary : duplicate).details.executionId,
      taskId: primaryFirst ? "standards" : "duplicate",
      findingPosition: 0,
    };
    const cause: Record<string, number> = {
      standards: 0,
      spec: 1,
      states: 2,
      duplicate: 0,
      exclusive: 3,
    };
    const deliver = async (run: typeof primary, ids: string[]) => {
      const { batchId, executionId } = run.details;
      const assessments = [];
      for (const id of ids) {
        const late = id === (primaryFirst ? "duplicate" : "standards");
        await submitReview(sdk, current, id, [numberedFinding(cause[id])]);
        assessments.push({
          taskId: id,
          findingPosition: 0,
          correctness: "confirmed",
          relevance: late ? "no-longer-applicable" : "relevant",
          ...(late && { duplicateOf }),
        });
      }
      const result = await current.invoke("agent_result", { batchId, wait: true });
      expect(text(result)).toContain("review_feedback");
      const feedback = await current.invoke("review_feedback", { executionId, assessments });
      expect(expectStructuredOutput(feedback)).toMatchObject({
        recorded: assessments,
        rejected: [],
        missing: [],
      });
      expect(text(await current.invoke("agent_result", { batchId }))).not.toContain(
        "review_feedback",
      );
    };
    if (primaryFirst) await deliver(primary, axes);
    else await deliver(duplicate, ["duplicate"]);
    writeFileSync(join(current.ctx.cwd, "tracked.txt"), "fixed\n");
    await deliver(exclusive, ["exclusive"]);
    if (primaryFirst) await deliver(duplicate, ["duplicate"]);
    else await deliver(primary, axes);

    await current.reopenParent();
    expect(
      current.manager
        .getBranch()
        .filter(
          (entry) => entry.type === "custom" && entry.customType === REVIEW_FEEDBACK_ENTRY_TYPE,
        ),
    ).toHaveLength(3);
    const file = current.manager.getSessionFile();
    if (!file) throw new Error("Missing persistent parent");
    const report = readReviewPilotReport({ sessionsDir: dirname(file) });
    expect(report.reviews).toMatchObject({ starts: 3, completions: 3 });
    expect(report.tasks).toMatchObject({
      total: 5,
      assessments: { confirmed: 5, missing: 0 },
      usefulness: { hits: 4 },
    });
    expect(report.selection.comparisons).toMatchObject({
      groups: { samples: 1, additional: 1, additionalBlocking: 1, incomplete: 0 },
      reviewers: [
        { slot: 1, modelId: "test/free", additional: 0, exclusive: 0 },
        { slot: 4, modelId: "test/second", additional: 1, exclusive: 1 },
      ],
    });
  },
);

it("preserves slot numbers across disabled reviewers and reports local availability", async () => {
  const { current } = await setup();
  await current.pi.emit("session_start", { type: "session_start", reason: "resume" }, current.ctx);
  const description = getTools(current.pi)
    .filter((tool) => tool.name === "review_run")
    .at(-1)?.description;
  expect(description).toMatch(/1\D+test\/free\W+available locally\b/);
  expect(description).not.toContain("disabled");
  expect(description).toMatch(/4\D+test\/second\W+unavailable locally\b/);
  expect(description).toMatch(/2\D+test\/second\W+unavailable locally\b/);
});

it.each(["print", "json"] as const)(
  "does not offer slots in %s and records rejected launches once",
  async (mode) => {
    const { current, target } = await setup();
    const primary = await current.invoke("review_run", { target, tasks: [task("primary")] });
    const ctx = { ...current.ctx, mode };
    await current.pi.emit("session_start", { type: "session_start", reason: "resume" }, ctx);
    const tool = getTools(current.pi)
      .filter((t) => t.name === "review_run")
      .at(-1);
    expect(tool?.description).not.toContain("test/free");
    await expect(
      getTool(current.pi, "review_run").execute(
        "invalid",
        {
          target,
          tasks: [task("extra")],
          additionalReviewer: 1,
          primaryExecutionId: primary.details.executionId,
        },
        undefined,
        undefined,
        ctx,
      ),
    ).rejects.toThrow(/TUI or RPC/);
    expect(
      pilotRecords(current.manager.getBranch()).filter((r) => r.role === "additional"),
    ).toMatchObject([
      { kind: "review-start" },
      { status: "failed", linkStatus: "ok", reviewerSessionStarted: false },
    ]);
  },
);

it("records launch lookup, timeout and thinking level failures without starting a reviewer", async () => {
  const { current, target } = await setup();
  const started = await current.invoke("review_run", { target, tasks: [task("primary")] });
  const request = {
    target,
    tasks: [task("extra")],
    additionalReviewer: 1,
    primaryExecutionId: started.details.executionId,
  };
  await expect(
    getTool(current.pi, "review_run").execute(
      "no-launch",
      request,
      undefined,
      undefined,
      current.ctx,
    ),
  ).rejects.toThrow(/launch/);
  writeFileSync(
    join(current.ctx.cwd, ".pi/supi/config.json"),
    JSON.stringify({
      review: {
        pilotEnabled: true,
        reviewerThinkingLevel: "invalid-primary",
        additionalReviewerThinkingLevel: "invalid-default",
        additionalReviewers: [
          { model: "test/free", timeoutSeconds: 0, thinkingLevel: "low" },
          { model: "test/free" },
          { model: "test/free", thinkingLevel: "invalid-slot" },
        ],
      },
    }),
  );
  await expect(current.invoke("review_run", request)).rejects.toThrow(/timeoutSeconds/);
  for (const additionalReviewer of [2, 3]) {
    await expect(current.invoke("review_run", { ...request, additionalReviewer })).rejects.toThrow(
      /thinking level/i,
    );
  }
  expect(
    pilotRecords(current.manager.getBranch()).filter((r) => r.role === "additional"),
  ).toMatchObject([
    { kind: "review-start" },
    { status: "failed", linkStatus: "ok", reviewerSessionStarted: false },
    { kind: "review-start", reviewer: { requestedThinkingLevel: "low" } },
    { status: "failed", linkStatus: "ok", reviewerSessionStarted: false },
    { kind: "review-start", slot: 2 },
    { status: "failed", linkStatus: "ok", reviewerSessionStarted: false },
    { kind: "review-start", slot: 3 },
    { status: "failed", linkStatus: "ok", reviewerSessionStarted: false },
  ]);
  await waitForReviewers(current, 1);
});

it.each([
  ["continue", "follow-up"],
  ["verify", "verification"],
])("excludes registered %s from fresh committed selections", async (selector, workload) => {
  const { current, target } = await setup();
  const started = await current.invoke("review_run", { target, tasks: [task("primary")] });
  await waitForReviewers(current, 1);
  await submitReview(sdk, current, "primary", [numberedFinding(0)]);
  const result = await current.invoke("agent_result", {
    batchId: started.details.batchId,
    wait: true,
  });
  const [{ conversationId }] = result.details.results as { conversationId: string }[];
  writeFileSync(join(current.ctx.cwd, "tracked.txt"), "fixed\n");
  await current.invoke("review_run", { tasks: [{ [selector]: { conversationId } }] });
  expect(pilotRecords(current.manager.getBranch()).at(-1)).toMatchObject({
    kind: "review-start",
    workload,
  });
  await waitForReviewers(current, 1);
});

it("records explicit skips only for eligible primaries and separates excluded workloads", async () => {
  const { current, target } = await setup();
  const primary = { target, tasks: [task("primary")], selectedSlots: [] };
  await current.invoke("review_run", primary);
  await current.invoke("review_run", { tasks: [task("state", "state")] });
  writeFileSync(join(current.ctx.cwd, "tracked.txt"), "working tree");
  await current.invoke("review_run", { tasks: [task("working")] });
  const starts = pilotRecords(current.manager.getBranch()).filter((r) => r.kind === "review-start");
  expect(starts).toMatchObject([
    { workload: "committed-change", selectedSlots: [] },
    { workload: "state-only" },
    { workload: "working-tree" },
  ]);
  await expect(current.invoke("review_run", { ...primary, additionalReviewer: 1 })).rejects.toThrow(
    /selectedSlots/,
  );
  await waitForReviewers(current, 3);
});

it.each([true, false])(
  "links complete reports after late collection (primary first: %s)",
  async (primaryFirst) => {
    const { current, target } = await setup();
    const primary = await current.invoke("review_run", { target, tasks: [task("primary")] });
    const extra = await current.invoke("review_run", {
      target,
      tasks: [task("extra")],
      additionalReviewer: 1,
      primaryExecutionId: primary.details.executionId,
    });
    await waitForReviewers(current, 2);
    const first = primaryFirst ? primary : extra;
    const late = primaryFirst ? extra : primary;
    const firstId = primaryFirst ? "primary" : "extra";
    const lateId = primaryFirst ? "extra" : "primary";
    const collect = async (taskId: string, batchId: unknown) => {
      await submitReview(sdk, current, taskId, [numberedFinding(0), numberedFinding(1)]);
      await current.invoke("agent_result", { batchId, wait: true });
    };
    const assess = async (executionId: unknown, assessments: unknown[]) =>
      expectStructuredOutput(await current.invoke("review_feedback", { executionId, assessments }));
    const assessment = {
      taskId: firstId,
      findingPosition: 0,
      correctness: "confirmed",
      relevance: "relevant",
    };
    const duplicateOf = {
      executionId: late.details.executionId,
      taskId: lateId,
      findingPosition: 0,
    };
    await collect(firstId, first.details.batchId);
    expect(
      await assess(first.details.executionId, [
        assessment,
        { ...assessment, findingPosition: 1, duplicateOf },
      ]),
    ).toMatchObject({
      recorded: [assessment],
      rejected: [{ field: "duplicateOf", reason: "pending" }],
      missing: [{ taskId: firstId, findingPosition: 1 }],
    });
    await collect(lateId, late.details.batchId);
    expect(await assess(first.details.executionId, [{ ...assessment, duplicateOf }])).toMatchObject(
      {
        recorded: [{ ...assessment, duplicateOf }],
        rejected: [],
      },
    );
    expect(
      await assess(late.details.executionId, [
        {
          ...assessment,
          taskId: lateId,
          duplicateOf: {
            executionId: first.details.executionId,
            taskId: firstId,
            findingPosition: 1,
          },
        },
        {
          ...assessment,
          taskId: lateId,
          duplicateOf: {
            executionId: first.details.executionId,
            taskId: firstId,
            findingPosition: 0,
          },
        },
      ]),
    ).toMatchObject({
      recorded: [{ duplicateOf: { taskId: firstId, findingPosition: 1 } }],
      rejected: [{ field: "duplicateOf", reason: "cycle" }],
    });
    await current.reopenParent();
    const file = current.manager.getSessionFile();
    if (!file) throw new Error("Missing persistent parent");
    const { joinedReviews } = analyzeReviewPilotSessions([readReviewPilotEntries(file)], {});
    const causes = joinedReviews.map((review) => review.findings[0]?.causeKey);
    expect(causes).toHaveLength(2);
    expect(causes[0]).toBeDefined();
    expect(causes[1]).toBe(causes[0]);

    const leaf = current.manager.getLeafId();
    if (!leaf) throw new Error("Missing session leaf");
    current.manager.createBranchedSession(leaf);
    expect(await assess(first.details.executionId, [])).toMatchObject({
      missing: [{ taskId: firstId, findingPosition: 1 }],
    });
    expect(
      await assess(first.details.executionId, [{ ...assessment, findingPosition: 1, duplicateOf }]),
    ).toMatchObject({
      rejected: [{ reason: "foreign" }],
    });
    expect(
      await assess(first.details.executionId, [
        { ...assessment, findingPosition: 1, duplicateOf: { taskId: firstId, findingPosition: 0 } },
      ]),
    ).toMatchObject({
      rejected: [{ field: "duplicateOf", reason: "cycle" }],
      missing: [{ taskId: firstId, findingPosition: 1 }],
    });
    expect(await assess(first.details.executionId, [assessment])).toMatchObject({
      recorded: [assessment],
    });
    const fork = current.manager.getSessionFile();
    if (!fork) throw new Error("Missing fork");
    const replay = analyzeReviewPilotSessions([readReviewPilotEntries(fork)], {});
    expect(replay.joinedReviews.map((review) => review.findings[0]?.causeKey)[0]).not.toBe(
      replay.joinedReviews[1]?.findings[0]?.causeKey,
    );
  },
);

it("keeps the measured start when disabled during committed preparation", async () => {
  const { current, target } = await setup();
  const tool = getTool(current.pi, "review_run");
  const controller = new AbortController();
  await expect(
    tool.execute(
      "call",
      { target, tasks: [task("primary")], mode: "foreground" },
      controller.signal,
      (update: { details: { targetTitle?: string } }) => {
        if (!update.details.targetTitle) return;
        writeFileSync(
          join(current.ctx.cwd, ".pi/supi/config.json"),
          JSON.stringify({ review: { pilotEnabled: false } }),
        );
        controller.abort();
      },
      current.ctx,
    ),
  ).rejects.toThrow(/abort/i);
  expect(pilotRecords(current.manager.getBranch())).toEqual([
    expect.objectContaining({ kind: "review-start", role: "primary" }),
  ]);
});

it("exposes the measured execution before collection, even for repeated identical targets", async () => {
  const { current, target } = await setup();
  const first = await current.invoke("review_run", {
    target: { committed: { from: "HEAD^" } },
    tasks: [task("first")],
  });
  const second = await current.invoke("review_run", { target, tasks: [task("second")] });
  const { executionId } = first.details as { executionId: string };
  expect(text(first)).toContain(executionId);
  expect(text(first)).toContain(target.committed.from);
  expect(text(first)).toContain(target.committed.to);
  expect(second.details).not.toMatchObject({ executionId });
  const extra = await current.invoke("review_run", {
    target,
    additionalReviewer: 1,
    primaryExecutionId: executionId,
    tasks: [task("extra")],
  });
  const extraId = (extra.details as { executionId: string }).executionId;
  expect(extraId).not.toBe(executionId);
  await waitForReviewers(current, 3);
  const sessionFile = current.manager.getSessionFile();
  if (!sessionFile) throw new Error("Missing session file");
  const sessionsDir = dirname(sessionFile);
  expect(readReviewPilotReport({ sessionsDir }).selection).toMatchObject({
    changes: { eligible: 1, selected: 1 },
    primaries: { eligible: 2, unknownSelection: 1 },
    additional: { attempts: 1, missingCompletion: 1, completed: 0 },
  });
  await submitReview(sdk, current, "extra");
  await current.invoke("agent_result", { batchId: extra.details.batchId, wait: true });
  expect(readReviewPilotReport({ sessionsDir }).selection).toMatchObject({
    changes: { completed: 0, assessed: 0 },
    additional: { completed: 1, assessed: 1 },
  });
  for (const [id, started] of [
    ["first", first],
    ["second", second],
  ] as const) {
    await submitReview(sdk, current, id);
    await current.invoke("agent_result", {
      batchId: (started.details as { batchId: string }).batchId,
      wait: true,
    });
  }
  await current.reopenParent();
  expect(readReviewPilotReport({ sessionsDir }).selection?.additional).toMatchObject({
    attempts: 1,
    started: 1,
    completed: 1,
    assessed: 1,
    missingCompletion: 0,
  });
  const records = pilotRecords(current.manager.getBranch());
  const evidence = {
    fromCommit: target.committed.from,
    toCommit: target.committed.to,
    diffHash: (first.details as { workspaceReceipt: { observedDiffHash: string } }).workspaceReceipt
      .observedDiffHash,
  };
  expect(records).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "review-completion",
        executionId,
        role: "primary",
        evidence,
      }),
      expect.objectContaining({
        kind: "review-start",
        executionId: extraId,
        role: "additional",
        slot: 1,
      }),
      expect.objectContaining({
        kind: "review-completion",
        executionId: extraId,
        role: "additional",
        slot: 1,
        primaryExecutionId: executionId,
        reviewerSessionStarted: true,
        submissionReminder: {
          timeoutMs: expect.any(Number),
          remainingMs: null,
          singleCharacterSummary: false,
        },
        linkStatus: "ok",
        evidence,
      }),
    ]),
  );
});

it.each(["foreground", "background"])(
  "counts a linked second opinion resumed in %s as a new attempt on the same change",
  async (mode) => {
    const { current, target } = await setup(true, ["free", "second"]);
    const { inspectTarget, resultsOf, submitSuccess, waitForChild } =
      createReviewFollowUpHelpers(sdk);
    const primary = await current.invoke("review_run", { target, tasks: [task("primary")] });
    const primaryExecutionId = primary.details.executionId;
    await submitSuccess(await waitForChild(current, 0));
    await current.invoke("agent_result", { batchId: primary.details.batchId, wait: true });

    const extra = await current.invoke("review_run", {
      target,
      additionalReviewer: 4,
      primaryExecutionId,
      tasks: [task("extra")],
    });
    const child = await waitForChild(current, 1);
    inspectTarget(child);
    child.failProvider("503 Service Unavailable");
    const failed = await current.invoke("agent_result", {
      batchId: extra.details.batchId,
      wait: true,
    });
    const [result] = resultsOf(failed);
    expect(result).toMatchObject({ status: "failed", resumeId: expect.any(String) });

    const request = { mode, tasks: [{ resume: { resumeId: result?.resumeId } }] };
    const settings = join(current.ctx.cwd, ".pi/supi/config.json");
    writeFileSync(settings, JSON.stringify({ review: { pilotEnabled: false } }));
    await expect(current.invoke("review_run", request)).rejects.toThrow(/pilot/i);
    writeFileSync(settings, JSON.stringify({ review: { pilotEnabled: true } }));
    const registry = current.ctx.modelRegistry;
    const available = registry.getAvailable;
    registry.getAvailable = () => available().filter((model) => model.id !== "second");
    await expect(current.invoke("review_run", request)).rejects.toThrow(
      /original.*test\/second.*unavailable/i,
    );
    registry.getAvailable = available;
    const pending = current.invoke("review_run", request);
    const resumed = await waitForChild(current, 2, mode === "foreground" ? pending : undefined);
    resumed.session.messages = resumed.session.sessionManager.buildSessionContext().messages;
    await submitSuccess(resumed);
    const response = await pending;
    const completed =
      mode === "foreground"
        ? response
        : await current.invoke("agent_result", { batchId: response.details.batchId, wait: true });
    const [reviewer] = resultsOf(completed);
    expect(reviewer).toMatchObject({ status: "completed", modelId: "test/second" });
    for (const receipt of new Set([response, completed])) {
      const summary = text(receipt);
      expect(summary).toContain(`Original Review ID: ${extra.details.executionId}`);
      expect(summary).toContain(`Primary Review ID: ${primaryExecutionId}`);
      expect(summary).toContain("test/second");
      expect(summary).toContain(`thinking: ${reviewer?.effectiveThinkingLevel}`);
      expect(summary).toContain("600 s");
      expect(summary).toContain("slot 4");
      expect(summary).not.toContain(result?.resumeId as string);
    }
    await expect(current.invoke("review_run", request)).rejects.toThrow(/already|stale/i);

    const attempts = pilotRecords(current.manager.getBranch()).filter(
      (record) => record.kind === "review-completion" && record.role === "additional",
    );
    expect(attempts).toHaveLength(3);
    expect(attempts[1]).toMatchObject({ status: "failed", delivery: mode, slot: 4 });
    expect(attempts[2]).toMatchObject({
      delivery: mode,
      slot: 4,
      primaryExecutionId,
      linkStatus: "ok",
      evidence: {
        fromCommit: target.committed.from,
        toCommit: target.committed.to,
        diffHash: (primary.details.workspaceReceipt as { observedDiffHash: string })
          .observedDiffHash,
      },
    });
    const sessionsDir = join(current.ctx.cwd, "sessions");
    expect(readReviewPilotReport({ sessionsDir }).selection).toMatchObject({
      changes: { eligible: 1, completed: 1 },
      additional: { attempts: 3, failed: 2, completed: 1 },
      excluded: { unpaired: 0 },
    });
  },
);

it("rejects a matching patch on different commits and an anchor outside the active branch", async () => {
  const { current, target } = await setup();
  const root = current.manager.appendCustomEntry("branch-point", {});
  const first = await current.invoke("review_run", { target, tasks: [task("primary")] });
  const primaryExecutionId = (first.details as { executionId: string }).executionId;
  await waitForReviewers(current, 1);
  await submitReview(sdk, current, "primary");
  await current.invoke("agent_result", {
    batchId: (first.details as { batchId: string }).batchId,
    wait: true,
  });
  const extra = { target, additionalReviewer: 1, primaryExecutionId, tasks: [task("extra")] };
  git(current.ctx.cwd, "commit", "--allow-empty", "-m", "same patch");
  const to = git(current.ctx.cwd, "rev-parse", "HEAD").trim();
  await expect(
    current.invoke("review_run", {
      ...extra,
      target: { committed: { ...target.committed, to } },
    }),
  ).rejects.toThrow(/different committed change/i);
  expect(pilotRecords(current.manager.getBranch())).not.toContainEqual(
    expect.objectContaining({ primaryExecutionId }),
  );
  const records = pilotRecords(current.manager.getBranch());
  expect(records.slice(-2)).toMatchObject([
    { kind: "review-start", role: "additional", requestedPrimaryExecutionId: primaryExecutionId },
    {
      kind: "review-completion",
      status: "failed",
      linkStatus: "mismatch",
      requestedPrimaryExecutionId: primaryExecutionId,
    },
  ]);
  await expect(
    current.invoke("review_run", {
      ...extra,
      tasks: [{ ...task("extra"), sources: [{ path: "missing-criteria.md" }] }],
    }),
  ).rejects.toThrow(/missing-criteria.md/);
  const failed = pilotRecords(current.manager.getBranch()).at(-1);
  expect(failed).toMatchObject({ kind: "review-completion", status: "failed", linkStatus: "ok" });
  expect(failed).not.toHaveProperty("primaryExecutionId");
  const [start] = records;
  const entry = current.manager
    .getBranch()
    .find((item) => item.type === "custom" && item.customType === "supi-review-pilot-frozen");
  if (entry?.type !== "custom") throw new Error("Missing frozen change");
  const frozen = entry.data as { evidence: { diffHash: string } };
  current.manager.branch(root);
  await expect(current.invoke("review_run", extra)).rejects.toThrow(
    /unknown or ineligible primary/i,
  );
  for (const mismatch of [
    { sessionId: "foreign" },
    { projectKey: "foreign" },
    { role: "additional", slot: 1 },
    { evidence: { ...frozen.evidence, diffHash: "0".repeat(64) } },
  ]) {
    current.manager.branch(root);
    const changedPatch = "evidence" in mismatch;
    current.manager.appendCustomEntry(
      "supi-review-pilot",
      changedPatch ? start : { ...start, ...mismatch },
    );
    current.manager.appendCustomEntry(
      entry.customType,
      changedPatch ? { ...frozen, ...mismatch } : frozen,
    );
    await expect(current.invoke("review_run", extra)).rejects.toThrow(
      changedPatch ? /different committed change/i : /unknown or ineligible primary/i,
    );
    expect(pilotRecords(current.manager.getBranch()).at(-1)).toMatchObject({
      kind: "review-completion",
      linkStatus: changedPatch ? "mismatch" : "ineligible",
    });
  }
  expect(current.children).toHaveLength(1);
});

it("retains a selected slot's failed model resolution before session creation", async () => {
  const { current, target } = await setup();
  const started = await current.invoke("review_run", {
    target,
    selectedSlots: [2],
    tasks: [task("primary")],
  });
  const primaryExecutionId = (started.details as { executionId: string }).executionId;
  await expect(
    current.invoke("review_run", {
      target,
      additionalReviewer: 2,
      primaryExecutionId,
      tasks: [task("extra")],
    }),
  ).rejects.toThrow(/unavailable/);
  expect(pilotRecords(current.manager.getBranch()).slice(-2)).toMatchObject([
    {
      kind: "review-start",
      role: "additional",
      slot: 2,
      requestedPrimaryExecutionId: primaryExecutionId,
    },
    {
      kind: "review-completion",
      status: "failed",
      tasks: [],
      linkStatus: "ok",
      reviewer: { modelId: "test/second" },
    },
  ]);
  await waitForReviewers(current, 1);
});

it("rejects unknown links before resolving the target without copying private text", async () => {
  const { current, target } = await setup();
  const primaryExecutionId = "/private/notes";
  await expect(
    current.invoke("review_run", {
      target: { committed: { ...target.committed, to: "a".repeat(40) } },
      additionalReviewer: 1,
      primaryExecutionId,
      tasks: [task("extra")],
    }),
  ).rejects.toThrow(/unknown or ineligible primary/i);
  const records = pilotRecords(current.manager.getBranch());
  expect(records).toMatchObject([
    { kind: "review-start", requestedPrimaryExecutionId: null },
    {
      kind: "review-completion",
      status: "failed",
      requestedPrimaryExecutionId: null,
      linkStatus: "ineligible",
    },
  ]);
  expect(JSON.stringify(records)).not.toContain(primaryExecutionId);
});

it("requires a measured second opinion for explicit links but allows unmeasured standalone runs", async () => {
  const { current, target } = await setup(false);
  const request = { target, tasks: [task("standalone")] };
  const linked = { ...request, primaryExecutionId: "unknown" };
  await expect(current.invoke("review_run", linked)).rejects.toThrow(/additionalReviewer/i);
  await expect(current.invoke("review_run", { ...linked, additionalReviewer: 1 })).rejects.toThrow(
    /requires the Review Pilot/i,
  );
  const started = await current.invoke("review_run", { ...request, additionalReviewer: 1 });
  expect(started.details).not.toHaveProperty("executionId");
  await waitForReviewers(current, 1);
  expect(pilotRecords(current.manager.getBranch())).toHaveLength(0);
});
