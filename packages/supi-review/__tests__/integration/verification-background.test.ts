import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundHarness, ControlledChild } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, expect, it, vi } from "vitest";
import type { ReviewCheckpoint } from "../../src/tool/review_run/checkpoint-types.ts";
import * as execution from "../../src/tool/review_run/execute.ts";
import {
  finding,
  reviewerInputsForChild,
  reviewHarness,
  waitForReviewers,
} from "../helpers/background-review.ts";
import { git } from "../helpers/git.ts";
import { changeTask, createReviewFollowUpHelpers } from "../helpers/review-follow-up.ts";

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

const { inspectTarget, resultsOf, submitSuccess } = createReviewFollowUpHelpers(sdk);
const gaps = ["missing-context", "empty-delta"] as const;
const resolved = [{ reference: "F1", disposition: "resolved", explanation: "Value replaced." }];

// Keep the real launch entry, session-bound owner and claims. Only the test chooses the
// internal execute function; the tool input remains an ordinary continuation.
function routeVerificationCalls() {
  const makeFull = execution.makeRunReviewExecute;
  let requested: string | undefined;
  vi.spyOn(execution, "makeRunReviewExecute").mockImplementation((options = {}) => {
    const full = makeFull(options);
    return (...args) => {
      if (!requested) return full(...args);
      const verify = execution.makeInternalVerificationExecute(options, new Map([[requested, {}]]));
      return verify(...args);
    };
  });
  return async (current: BackgroundHarness, conversationId: string, siblings: unknown[] = []) => {
    requested = conversationId;
    try {
      return await current.invoke("review_run", {
        mode: "background",
        tasks: [{ continue: { conversationId } }, ...siblings],
      });
    } finally {
      requested = undefined;
    }
  };
}

async function escalate(
  child: ControlledChild,
  prior: ReviewCheckpoint,
  gap: (typeof gaps)[number],
) {
  inspectTarget(child, "tracked.txt", "fixed\n");
  const { inputs } = reviewerInputsForChild(sdk, child);
  const submit = inputs.customTools.find((tool) => tool.name === "submit_review");
  if (!submit) throw new Error("Missing submit_review.");
  const result = await submit.execute(
    "escalate",
    {
      summary: "Unable to bound downstream impact.",
      findings: [],
      reconciliation: resolved,
      criteriaCoverage: { status: "complete" },
      coverage: {
        status: "unbounded",
        checked: "Value replacement",
        excluded: "Dynamic callers",
        reason: "Cannot identify all consumers.",
      },
    } as never,
    undefined,
    undefined,
    undefined as never,
  );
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

it.each(gaps)("keeps %s escalation full-only across collection and restart", async (gap) => {
  const verify = routeVerificationCalls();
  harness = await reviewHarness(sdk, {}, { persistentParent: true });
  const current = harness;
  const cwd = current.ctx.cwd;
  const base = git(cwd, "rev-parse", "HEAD");
  git(cwd, "commit", "-am", "first change");
  const first = current.invoke("review_run", {
    mode: "foreground",
    target: { committed: { from: base } },
    tasks: [changeTask()],
  });
  await waitForReviewers(current, 1, first);
  const original = current.child("change");
  inspectTarget(original);
  await submitSuccess(original, "ORIGINAL REVIEWER HISTORY", [finding]);
  const prior = resultsOf(await first)[0]?.checkpoint as ReviewCheckpoint;
  expect(prior).toMatchObject({ result: { findingReferences: ["F1"] } });
  const { conversationId } = prior;
  writeFileSync(join(cwd, "tracked.txt"), "fixed\n");
  git(cwd, "commit", "-am", "replace value");

  const started = await verify(current, conversationId, [
    changeTask("fresh"),
    changeTask("failed"),
  ]);
  const batchId = started.details.batchId;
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
    expect(sibling).toMatchObject({ taskId: "fresh", verdict: "pass" });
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
