import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { getTool } from "@mrclrchtr/supi-test-utils";
import type { BackgroundHarness, ControlledChild } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, expect, it, vi } from "vitest";
import type { ReviewCheckpoint } from "../../src/tool/review_run/checkpoint-types.ts";
import {
  finding,
  fullReport,
  reviewHarness,
  text,
  waitForReviewers,
} from "../helpers/background-review.ts";
import { git } from "../helpers/git.ts";
import { changeTask, createReviewFollowUpHelpers } from "../helpers/review-follow-up.ts";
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

const { inspectTarget, resultsOf, submitSuccess, verificationBaseline, submitVerification } =
  createReviewFollowUpHelpers(sdk);
const gaps = ["missing-context", "empty-delta"] as const;
const resolved = [{ reference: "F1", disposition: "resolved", explanation: "Value replaced." }];

function verify(current: BackgroundHarness, conversationId: string, siblings: unknown[] = []) {
  return current.invoke("review_run", {
    mode: "background",
    tasks: [{ verify: { conversationId } }, ...siblings],
  });
}

async function escalate(
  child: ControlledChild,
  prior: ReviewCheckpoint,
  gap: (typeof gaps)[number],
) {
  inspectTarget(child, "tracked.txt", "fixed\n");
  const result = await submitVerification(child, {
    summary: "Unable to bound downstream impact.",
    reconciliation: resolved,
    coverage: {
      status: "unbounded",
      checked: "Value replacement",
      excluded: "Dynamic callers",
      reason: "Cannot identify all consumers.",
    },
  });
  expect(result.details).toMatchObject({ outcome: "full_review_required" });

  // Fail capture only after the actual submission has passed its current-evidence gate.
  const manager = child.session.sessionManager;
  child.finish("UNSAVED REVIEWER HISTORY");
  if (gap === "missing-context") {
    vi.spyOn(manager, "getEntries").mockImplementation(() => {
      throw new Error("History unavailable");
    });
  } else {
    vi.spyOn(manager, "getEntries").mockReturnValue([...prior.entries]);
    vi.spyOn(manager, "getLeafId").mockReturnValue(prior.leafId);
  }
}

it("keeps the handle across collections but rejects it after only one reviewer advances", async () => {
  const current = await reviewHarness(sdk, {}, { persistentParent: true });
  harness = current;
  const cwd = current.ctx.cwd;
  const from = git(cwd, "rev-parse", "HEAD");
  git(cwd, "commit", "-am", "B");
  const started = await current.invoke("review_run", {
    mode: "background",
    target: { committed: { from } },
    tasks: [changeTask("one"), changeTask("two")],
  });
  await waitForReviewers(current, 2);
  for (const child of current.children) {
    inspectTarget(child);
    await submitSuccess(child);
  }
  const collect = () =>
    current.invoke("agent_result", { batchId: started.details.batchId, wait: true });
  const first = await collect();
  const { followUpId } = first.details;
  expect(followUpId).toMatch(/^fixcheck-/);
  const repeat = await collect();
  expect(expectStructuredContent(getTool(current.pi, "agent_result"), repeat)).toMatchObject({
    followUpId,
  });
  expect(resultsOf(repeat).every((task) => !task.checkpoint)).toBe(true);
  writeFileSync(join(cwd, "tracked.txt"), "fixed\n");
  git(cwd, "commit", "-am", "C");
  const run = () =>
    current.invoke("review_run", { mode: "foreground", tasks: [{ verify: { followUpId } }] });
  const pending = run();
  await waitForReviewers(current, 2, pending);
  const [failed, success] = current.children.slice(2);
  if (!failed || !success) throw new Error("Missing reviewers");
  failed.finish("No submission");
  inspectTarget(success, "tracked.txt", "fixed\n");
  await submitVerification(success, { reconciliation: [] });
  success.finish("Verified");
  const partial = await pending;
  expect(partial.details.followUpId).toBeUndefined();
  expect(partial.details.verificationUnavailable).toMatch(/failed/);
  const late = await collect();
  expect(late.details.followUpId).toBeUndefined();
  expect(late.details.verificationUnavailable).toMatch(/superseded/);
  await current.reopenParent();
  await expect(run()).rejects.toThrow(/stale/i);
  expect(current.children).toHaveLength(4);
});

it("previews Standards advice during fix verification and keeps the new finding actionable", async () => {
  const current = await reviewHarness(sdk, { postReviewPolicy: "verify-and-fix" });
  harness = current;
  const task = { ...changeTask("quality"), profile: "standards" };
  const { original, report } = await verificationBaseline(current, task);
  const conversationId = resultsOf(report)[0]?.conversationId;
  if (typeof conversationId !== "string") throw new Error("Missing conversation ID.");
  writeFileSync(join(current.ctx.cwd, "tracked.txt"), "fixed\n");
  git(current.ctx.cwd, "commit", "-am", "C");
  const started = await verify(current, conversationId, [changeTask("other")]);
  await waitForReviewers(current, 2);
  const other = current.child("other");
  const continued = current.children.find((child) => child !== original && child !== other);
  if (!continued) throw new Error("Missing verification reviewer.");
  const summary = "Optional judgement call: prefer a flag.\nThe sentinel works.";
  inspectTarget(continued, "tracked.txt", "fixed\n");
  await submitVerification(continued, {
    summary,
    findings: [{ ...finding, title: "New regression", blocksAcceptance: false }],
    coverage: { status: "complete", checked: "Fix\nCallers", excluded: "Other files" },
  });
  continued.finish("Verified");
  await vi.waitFor(() => expect(continued.runtime.dispose).toHaveBeenCalled());
  const batchId = started.details.batchId;
  const partial = await current.invoke("agent_result", { batchId });
  const range = text(partial).match(/prefer a flag\..*offset=(\d+) limit=(\d+)/);
  expect(range).not.toBeNull();
  const start = Number(range?.[1]) - 1;
  expect(
    fullReport(partial)
      .split("\n")
      .slice(start, start + Number(range?.[2]))
      .join("\n"),
  ).toBe(summary);
  expect(text(partial)).not.toContain("verify-and-fix");

  inspectTarget(other, "tracked.txt", "fixed\n");
  await submitSuccess(other, "Other task summary");
  const complete = await current.invoke("agent_result", { batchId, wait: true });
  expect(text(complete)).toContain("prefer a flag.");
  expect(text(complete)).not.toContain("Other task summary");
  expect(text(complete)).toContain("New regression");
  expect(text(complete)).toContain("verify-and-fix");
  expect(resultsOf(complete)[0]?.findings).toMatchObject([{ title: "New regression" }]);
});

it.each(gaps)("keeps %s escalation full-only across collection and restart", async (gap) => {
  harness = await reviewHarness(sdk, {}, { persistentParent: true });
  const current = harness;
  const cwd = current.ctx.cwd;
  const { original, report } = await verificationBaseline(current);
  const prior = resultsOf(report)[0]?.checkpoint as ReviewCheckpoint;
  expect(prior).toMatchObject({ result: { findingReferences: ["F1"] } });
  const { conversationId } = prior;
  writeFileSync(join(cwd, "tracked.txt"), "fixed\n");
  git(cwd, "commit", "-am", "replace value");

  const started = await verify(current, conversationId, [
    changeTask("fresh"),
    changeTask("failed"),
  ]);
  const batchId = started.details.batchId;
  expect(expectStructuredContent(getTool(current.pi, "review_run"), started)).toMatchObject({
    kind: "review-start",
    batchId,
  });
  await waitForReviewers(current, 3);
  const fresh = current.child("fresh");
  const failed = current.child("failed");
  const continued = current.children.find((child) => ![original, fresh, failed].includes(child));
  if (!continued) throw new Error("Missing verification reviewer.");
  await escalate(continued, prior, gap);
  inspectTarget(fresh, "tracked.txt", "fixed\n");
  await submitSuccess(fresh, "Independent assessment");
  failed.finish("No structured submission");

  const collect = () => current.invoke("agent_result", { batchId, wait: true }, { endTurn: false });
  const discarded = await current.invoke("agent_result", { batchId, wait: true }, false);
  expect(resultsOf(discarded)[0]?.checkpoint).toBeDefined();
  const conversationHints = (report: typeof discarded) =>
    report.content.flatMap((part) =>
      part.type === "text"
        ? part.text.split("\n").filter((line) => line.startsWith("Conversation:"))
        : [],
    );
  const hints = conversationHints(discarded);
  expect(hints).toHaveLength(2);
  expect(hints[0]).toContain("continue:");
  expect(hints[0]).not.toContain("verify:");
  expect(hints[1]).toContain("verify:");
  await current.endTurn();
  await expect(verify(current, conversationId)).rejects.toThrow(/agent_result/i);

  const copies = await Promise.all([collect(), collect()]);
  await current.endTurn();
  for (const copy of copies) {
    const [partial, sibling, failure] = resultsOf(copy);
    expect(partial).toMatchObject({
      conversationId,
      assessment: "verification",
      outcome: "full_review_required",
    });
    expect(partial).not.toHaveProperty("verdict");
    expect(sibling).toMatchObject({ taskId: "fresh", assessment: "full", verdict: "pass" });
    expect(failure).toMatchObject({ taskId: "failed", status: "failed" });
    expect(failure?.checkpoint).toBeUndefined();
  }
  const delivered = copies.flatMap(resultsOf).filter((task) => task.checkpoint);
  expect(delivered).toHaveLength(2);
  expect(delivered.find((task) => task.taskId === "fresh")?.checkpoint).toMatchObject({
    parentCheckpointId: null,
  });
  const escalation = delivered.find((task) => task.conversationId === conversationId)
    ?.checkpoint as ReviewCheckpoint;
  expect(escalation).toMatchObject({
    parentCheckpointId: prior.checkpointId,
    entries: [],
    leafId: prior.leafId,
    result: { assessment: "verification", outcome: "full_review_required" },
  });
  const repeat = await current.invoke("agent_result", { batchId });
  const output = expectStructuredContent(getTool(current.pi, "agent_result"), repeat);
  expect(output).toMatchObject({
    delivery: [{ status: "repeat" }, { status: "repeat" }, { status: "repeat" }],
    results: [
      {
        assessment: "verification",
        outcome: "full_review_required",
        coverage: { excluded: "Dynamic callers" },
        reconciliation: [
          { reference: "F1", disposition: "resolved", carried: true, blocksAcceptance: true },
        ],
      },
      { assessment: "full", verdict: "pass" },
      { status: "failed" },
    ],
  });
  expect(JSON.stringify(output)).not.toMatch(
    /ORIGINAL REVIEWER HISTORY|UNSAVED REVIEWER HISTORY|packetHash|checkpointId/,
  );
  expect(JSON.stringify(repeat.content)).toContain("full_review_required");
  expect(conversationHints(repeat)).toEqual(hints);
  expect(resultsOf(repeat).filter((task) => task.checkpoint)).toHaveLength(0);
  await expect(verify(current, conversationId)).rejects.toThrow(/full review/i);

  const tasks = [{ continue: { conversationId } }];
  const retry = await current.invoke("review_run", { mode: "background", tasks });
  await waitForReviewers(current, 1);
  const retryChild = current.children.at(-1);
  if (!retryChild) throw new Error("Missing reassessment reviewer.");
  retryChild.finish("Failed reassessment");
  const failure = await current.invoke("agent_result", {
    batchId: retry.details.batchId,
    wait: true,
  });
  expect(resultsOf(failure)[0]).toMatchObject({ status: "failed" });
  await current.reopenParent();
  await expect(verify(current, conversationId)).rejects.toThrow(/full review/i);

  const full = current.invoke("review_run", { mode: "foreground", tasks });
  await waitForReviewers(current, 1, full);
  const reviewer = current.children.at(-1);
  if (!reviewer) throw new Error("Missing full reviewer.");
  const history = JSON.stringify(reviewer.session.sessionManager.getEntries());
  expect(history).toContain("ORIGINAL REVIEWER HISTORY");
  expect(history).not.toContain("UNSAVED REVIEWER HISTORY");
  inspectTarget(reviewer, "tracked.txt", "fixed\n");
  await submitSuccess(reviewer, "Reassessed the whole change", [], resolved);
  expect(resultsOf(await full)[0]).toMatchObject({
    verdict: "pass",
    checkpoint: { parentCheckpointId: escalation.checkpointId },
  });
});
