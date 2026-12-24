import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { getTool } from "@mrclrchtr/supi-test-utils";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, expect, it, vi } from "vitest";
import {
  reviewHarness,
  submitReview,
  task,
  text,
  waitForReviewers,
} from "../helpers/background-review.ts";
import { git } from "../helpers/git.ts";
import { pilotRecords } from "../helpers/review-pilot.ts";

vi.mock("../../src/pilot-rollout.ts", () => ({ secondOpinionPilotActive: true }));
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

async function setup(pilotEnabled = true) {
  harness = await reviewHarness(
    sdk,
    {
      pilotEnabled,
      additionalReviewers: [{ model: "test/free" }],
    },
    { persistentParent: true },
  );
  const current = harness;
  const { cwd, model, modelRegistry } = current.ctx;
  if (!model) throw new Error("Missing test model");
  writeFileSync(join(cwd, ".pi/settings.json"), JSON.stringify({ enabledModels: ["test/free"] }));
  modelRegistry.getAvailable = () => [{ ...model, id: "free" }];
  const from = git(cwd, "rev-parse", "HEAD").trim();
  git(cwd, "commit", "-am", "change");
  const target = { committed: { from, to: git(cwd, "rev-parse", "HEAD").trim() } };
  return { current, target };
}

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
  for (const [id, started] of [
    ["first", first],
    ["second", second],
    ["extra", extra],
  ] as const) {
    await submitReview(sdk, current, id);
    await current.invoke("agent_result", {
      batchId: (started.details as { batchId: string }).batchId,
      wait: true,
    });
  }
  await current.reopenParent();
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
        linkStatus: "ok",
        evidence,
      }),
    ]),
  );
});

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
