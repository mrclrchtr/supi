import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { configureDebugRegistry, subscribeDebugPersistence } from "@mrclrchtr/supi-core/debug";
import { getTool } from "@mrclrchtr/supi-test-utils";
import type { BackgroundHarness, ControlledChild } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, expect, it, vi } from "vitest";
import { readSavedReviewConversations } from "../../src/tool/review_run/checkpoint-record.ts";
import { REVIEW_RETROSPECTIVE_GUIDANCE } from "../../src/tool/review_run/system-prompt.ts";
import { finding, reviewerInputsForChild, reviewHarness } from "../helpers/background-review.ts";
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
  vi.clearAllMocks();
});
const {
  inspectTarget,
  resultsOf,
  reviewRunEntries,
  startReview,
  submitSuccess,
  verificationBaseline,
  waitForChild,
  submitVerification,
} = createReviewFollowUpHelpers(sdk);

it.each(["child", "amend"])("isolates F1 claims after restart (%s)", async (kind) => {
  const current = await reviewHarness(sdk, {}, { persistentParent: true });
  harness = current;
  const cwd = current.ctx.cwd;
  const base = git(cwd, "rev-parse", "HEAD");
  git(cwd, "commit", "-am", "B");
  const ids = ["standards", "spec", "states"];
  const target = { committed: { from: base } };
  const run = (tasks: unknown[]) =>
    current.invoke("review_run", { mode: "foreground", target, tasks });
  const first = run(ids.map((id) => changeTask(id)));
  await waitForChild(current, 2, first);
  for (const id of ids) {
    const child = current.child(id);
    inspectTarget(child);
    await submitSuccess(child, id, [{ ...finding, description: `Correction for ${id}` }]);
  }
  const report = await first;
  const { followUpId } = report.details;
  expect(followUpId).toMatch(/^fixcheck-/);
  expect(JSON.stringify(report.content)).toContain(followUpId);
  expect(expectStructuredContent(getTool(current.pi, "review_run"), report)).toMatchObject({
    followUpId,
  });
  await current.reopenParent();
  writeFileSync(join(cwd, "tracked.txt"), "fixed\n");
  git(cwd, "commit", ...(kind === "amend" ? ["--amend"] : []), "-am", "C");
  const dispositions = ids.map((taskId) => ({
    taskId,
    ref: "F1",
    status: "fixed",
    reason: `Fixed for ${taskId}`,
  }));
  const tasks = [{ verify: { followUpId, dispositions } }];
  await expect(
    current.invoke("review_run", {
      mode: "foreground",
      target,
      tasks,
      sharedContext: "Only check the correction in C.",
    }),
  ).rejects.toThrow(/preserve.*shared context.*omit sharedContext/i);
  expect(current.children).toHaveLength(3);
  await expect(run([{ verify: { followUpId: "replay-123" } }])).rejects.toThrow(/followUpId/);
  await expect(run([{ verify: { conversationId: followUpId } }])).rejects.toThrow(/followUpId/);
  await expect(
    run([{ verify: { followUpId: resultsOf(report)[0]?.conversationId } }]),
  ).rejects.toThrow(/conversationId/);
  await expect(run([...tasks, changeTask()])).rejects.toThrow(/alone/);
  await expect(
    run([{ verify: { followUpId, dispositions: [{ ...dispositions[0], taskId: "unknown" }] } }]),
  ).rejects.toThrow(/unknown/i);
  await expect(
    run([{ verify: { followUpId, dispositions: [...dispositions, dispositions[1]] } }]),
  ).rejects.toThrow(/spec F1/);
  expect(current.children).toHaveLength(3);
  const pending = run(tasks);
  await waitForChild(current, 5, pending);
  for (const child of current.children.slice(3)) {
    const prompt = child.session.prompt.mock.calls[0]?.[0];
    const claims = dispositions.filter((d) => prompt.includes(d.reason));
    expect(claims).toHaveLength(1);
    for (const id of ids.filter((id) => id !== claims[0]?.taskId)) {
      expect(prompt.includes(`Correction for ${id}`)).toBe(kind === "amend");
    }
    expect(JSON.stringify(child.session.sessionManager.getEntries())).toContain(claims[0]?.taskId);
    inspectTarget(child, "tracked.txt", "fixed\n");
    await verify(child, { reconciliation: [resolved] });
  }
  expect(resultsOf(await pending)).toMatchObject(
    ids.map((taskId) => ({ taskId, assessment: "verification", outcome: "verified" })),
  );
  await expect(run(tasks)).rejects.toThrow(/stale/i);
  expect(current.children).toHaveLength(6);
});

const decision = "Alice accepts the frozen value for this release.";

async function initialReview(recovery = false) {
  const current = await reviewHarness(sdk, recovery ? { recoveryModel: "test/fallback" } : {});
  harness = current;
  const cwd = current.ctx.cwd;
  if (recovery) {
    writeFileSync(
      join(cwd, ".pi/settings.json"),
      JSON.stringify({ enabledModels: ["test/fallback"] }),
    );
    if (!current.ctx.model) throw new Error("Missing test model");
    const fallback = { ...current.ctx.model, id: "fallback" };
    current.ctx.modelRegistry.getAvailable = () => [fallback];
  }
  const { base } = await verificationBaseline(current, {
    ...changeTask(),
    instructions: `Review the value.\n${decision}`,
  });
  const latest = () => {
    const saved = readSavedReviewConversations(reviewRunEntries(current)).conversations[0];
    if (!saved?.latest || saved.unavailableReason)
      throw new Error(saved?.unavailableReason ?? "No checkpoint");
    return saved.latest;
  };
  const original = latest();
  const { conversationId } = original;
  const params = { tasks: [{ verify: { conversationId } }] };
  function next(label: string, verification = true) {
    writeFileSync(join(cwd, "tracked.txt"), `${label}\n`);
    git(cwd, "commit", "-am", label);
    const request = verification ? params : { tasks: [{ continue: { conversationId } }] };
    return startReview(current, request, current.children.length);
  }
  return { current, latest, original, base, next, params };
}

const resolved = {
  reference: "F1",
  disposition: "resolved",
  explanation: "The frozen value was removed.",
};
async function verify(child: ControlledChild, fields: Record<string, unknown>) {
  await submitVerification(child, fields);
  child.finish("Checked tracked.txt");
}

it.each([false, true])(
  "announces a retrospective during Fix Verification only when recordable: %s",
  async (recordable) => {
    const { next } = await initialReview();
    configureDebugRegistry({ enabled: true, agentRunRetrospectivesEnabled: true });
    const detach = recordable ? subscribeDebugPersistence(vi.fn()) : undefined;
    try {
      const { child, pending } = await next("C");
      const inputs = sdk.createAgentSession.mock.calls.at(-1)?.[0];
      const prompt = inputs.resourceLoader.getSystemPrompt();
      expect(prompt.includes(REVIEW_RETROSPECTIVE_GUIDANCE)).toBe(recordable);
      inspectTarget(child, "tracked.txt", "C\n");
      await verify(child, {});
      await pending;
      if (recordable) {
        await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
        child.finish("Retrospective complete");
      }
    } finally {
      detach?.();
      configureDebugRegistry({ enabled: false, agentRunRetrospectivesEnabled: false });
    }
  },
);

it("validates caller claims before dispatch and passes them to the reviewer without closing F1", async () => {
  const { current, original } = await initialReview();
  const { conversationId } = original;
  const claim = { ref: "F1", status: "fixed", reason: "Replaced the original tracked value." };
  const request = (dispositions: (typeof claim)[]) => ({
    tasks: [{ verify: { conversationId, dispositions } }],
  });
  const count = current.children.length;
  writeFileSync(join(current.ctx.cwd, "tracked.txt"), "C\n");
  for (const claims of [[claim, claim], [{ ...claim, ref: "F2" }]]) {
    await expect(
      current.invoke("review_run", { mode: "foreground", ...request(claims) }),
    ).rejects.toThrow(/caller disposition/i);
  }
  expect(current.children).toHaveLength(count);
  const { child, pending } = await startReview(current, request([claim]), count);
  expect(child.session.prompt.mock.calls[0]?.[0]).toContain(claim.reason);
  inspectTarget(child, "tracked.txt", "C\n");
  await verify(child, {
    reconciliation: [
      { ...resolved, disposition: "unverified", explanation: "Missing caller evidence" },
    ],
  });
  const dirty = await pending;
  expect(dirty.details.verificationUnavailable).toMatch(/commit/i);
  expect(JSON.stringify(dirty.content)).toContain("continue:");
  expect(JSON.stringify(dirty.content)).not.toContain("verify:");
  expect(resultsOf(dirty)[0]).toMatchObject({
    assessment: "verification",
    outcome: "incomplete",
  });
});

it("uses B→C and C→D for verification, carries F1 and returns to A→E for a full review", async () => {
  const { current, original, base, latest, next } = await initialReview();
  const c = await next("C");
  expect(c.child.session.prompt.mock.calls[0]?.[0]).toContain(
    `git diff --cached ${original.round?.target.toCommit} --`,
  );
  inspectTarget(c.child, "tracked.txt", "C\n");
  await verify(c.child, {
    reconciliation: [
      { ...resolved, disposition: "unverified", explanation: "Missing caller evidence" },
    ],
  });
  await c.pending;
  const partial = latest();
  expect(partial.result).toMatchObject({
    outcome: "incomplete",
    obligations: [{ reference: "F1" }],
  });
  expect(partial.round?.lastFullCheckpointId).toBe(original.checkpointId);
  const d = await next("D");
  expect(d.child.session.prompt.mock.calls[0]?.[0]).toContain(
    `git diff --cached ${partial.round?.target.toCommit} --`,
  );
  inspectTarget(d.child, "tracked.txt", "D\n");
  await verify(d.child, {});
  const delivered = await d.pending;
  const data = expectStructuredContent(getTool(current.pi, "review_run"), delivered);
  expect(data).toMatchObject({
    complete: true,
    workspaceReceipt: {
      fromCommit: base,
      toCommit: git(current.ctx.cwd, "rev-parse", "HEAD"),
      includeUncommittedChanges: true,
    },
    results: [
      {
        assessment: "verification",
        outcome: "verified",
        coverage: { checked: "Value replacement", excluded: "Other files" },
      },
    ],
  });
  expect(JSON.stringify(data)).not.toContain(decision);
  expect(JSON.stringify(delivered.content)).toContain("Reviewed state:");
  expect(JSON.stringify(delivered.content)).toContain("verify:");
  expect(JSON.stringify(delivered.content)).toContain("continue:");
  const verified = resultsOf(delivered)[0];
  expect(verified).toMatchObject({ outcome: "verified", obligations: [] });
  expect(verified).not.toHaveProperty("verdict");
  expect(latest().round?.lastFullCheckpointId).toBe(original.checkpointId);
  const e = await next("E", false);
  inspectTarget(e.child, "tracked.txt", "E\n");
  await submitSuccess(e.child);
  await e.pending;
  const complete = latest();
  expect(complete.round).toMatchObject({
    target: { fromCommit: base },
    lastFullCheckpointId: complete.checkpointId,
  });
  expect(complete.result).toMatchObject({ verdict: "pass" });
});

it("gives an amend reviewer a bounded peer hint without sharing the full assessment", async () => {
  const { current, original, base, params } = await initialReview();
  const peer = await startReview(
    current,
    {
      target: { committed: { from: base } },
      tasks: [changeTask("peer")],
    },
    current.children.length,
  );
  inspectTarget(peer.child);
  const title = "Do not round the corrected value";
  const correction = "Retain cents when displaying the total.";
  await submitSuccess(peer.child, "Private peer assessment", [
    {
      ...finding,
      title,
      description: `${correction} ${"More detail. ".repeat(80)}Long tail`,
      location: { path: "tracked.txt", startLine: 1, endLine: 1 },
    },
  ]);
  const [{ conversationId }] = resultsOf(await peer.pending);
  writeFileSync(join(current.ctx.cwd, "tracked.txt"), "corrected\n");
  git(current.ctx.cwd, "commit", "--amend", "-am", "C");
  const count = current.children.length;
  const pending = current.invoke("review_run", {
    mode: "foreground",
    tasks: [...params.tasks, { continue: { conversationId } }],
  });
  await waitForChild(current, count + 1, pending);
  for (const child of current.children.slice(count)) {
    inspectTarget(child, "tracked.txt", "corrected\n");
    const prompt = child.session.prompt.mock.calls[0]?.[0];
    if (prompt.includes(`git diff --cached ${original.round?.target.toCommit} --`)) {
      expect(prompt).toContain(title);
      expect(prompt).toContain(correction);
      expect(prompt).toMatch(/"path"\s*:\s*"tracked\.txt"/);
      expect(prompt).not.toContain("Long tail");
      expect(prompt).not.toContain("Private peer assessment");
      await verify(child, {
        findings: [{ ...finding, title: "Caller expects a number", blocksAcceptance: true }],
        blockerLinks: [
          {
            currentFinding: 1,
            basis: "fix",
            explanation: "The correction changed the return type.",
          },
        ],
      });
    } else await submitSuccess(child, "Reassessed", [], [resolved]);
  }
  expect(resultsOf(await pending)[0]).toMatchObject({
    outcome: "issues",
    findings: [{ title: "Caller expects a number" }],
    reconciliation: [{ reference: "F1", disposition: "resolved" }],
  });
});

it("verifies each amend and a subsequent commit against its predecessor while keeping A and F1", async () => {
  const { current, original, base, latest, params } = await initialReview();
  const { cwd } = current.ctx;
  const unverified = { ...resolved, disposition: "unverified", explanation: "Missing evidence" };
  for (const [label, reconciliation] of Object.entries({ C: [unverified], D: [resolved], E: [] })) {
    const predecessor = git(cwd, "rev-parse", "HEAD");
    writeFileSync(join(cwd, "tracked.txt"), `${label}\n`);
    const amend = label !== "E";
    git(cwd, "commit", ...(amend ? ["--amend"] : []), "-am", label);
    const { child, pending } = await startReview(current, params, current.children.length);
    expect(child.session.prompt.mock.calls[0]?.[0]).toContain(
      `git diff --cached ${predecessor} --`,
    );
    inspectTarget(child, "tracked.txt", `${label}\n`);
    await verify(child, { reconciliation });
    const delivered = await pending;
    expect(expectStructuredContent(getTool(current.pi, "review_run"), delivered)).toMatchObject({
      workspaceReceipt: { fromCommit: base, toCommit: git(cwd, "rev-parse", "HEAD") },
    });
    expect(resultsOf(delivered)[0]).toMatchObject({
      assessment: "verification",
      outcome: label === "C" ? "incomplete" : "verified",
      obligations: label === "C" ? [{ reference: "F1" }] : [],
      coverage: { excluded: "Other files" },
    });
    expect(latest().round?.lastFullCheckpointId).toBe(original.checkpointId);
  }
});

it("keeps a blocker and a carried obligation through escalation without duplicating linked targets", async () => {
  const { next, latest, current } = await initialReview();
  const c = await next("C");
  inspectTarget(c.child, "tracked.txt", "C\n");
  const regression = {
    ...finding,
    title: "Caller expects a number",
    description: "The changed value breaks numeric callers.",
  };
  await verify(c.child, {
    findings: [regression],
    blockerLinks: [
      {
        currentFinding: 1,
        basis: "F1",
        explanation: "Removing the frozen value broke the caller.",
      },
    ],
    reconciliation: [
      { ...resolved, disposition: "unverified", explanation: "Missing caller evidence" },
    ],
  });
  await c.pending;
  expect(latest().result).toMatchObject({
    outcome: "issues",
    findingReferences: ["F2"],
    obligations: [{ reference: "F1" }],
  });
  const before = reviewRunEntries(current);
  const d = await next("D");
  inspectTarget(d.child, "tracked.txt", "D\n");
  await verify(d.child, {
    findings: [regression],
    reconciliation: [
      {
        reference: "F2",
        disposition: "open",
        currentFinding: 1,
        explanation: "Caller still expects a number",
      },
      resolved,
    ],
    coverage: {
      status: "unbounded",
      checked: "Value",
      excluded: "Dynamic callers",
      reason: "Unknown impact",
    },
  });
  await d.pending;
  expect(latest().result).toMatchObject({
    outcome: "full_review_required",
    findingReferences: ["F3"],
    obligations: [{ reference: "F1" }],
  });
  const e = await next("E", false);
  inspectTarget(e.child, "tracked.txt", "E\n");
  await submitSuccess(e.child, "Full assessment", [], [resolved, { ...resolved, reference: "F3" }]);
  await e.pending;
  expect(latest().result).toMatchObject({ verdict: "pass" });
  expect(readSavedReviewConversations(before).conversations[0]?.latest?.result).toMatchObject({
    outcome: "issues",
  });
  const stale = [...before, ...reviewRunEntries(current).slice(-1)];
  expect(readSavedReviewConversations(stale).conversations[0]?.unavailableReason).toBeDefined();
});

it("retains authorized limitations across recovery, verification and a full review without reopening them", async () => {
  const { next, latest } = await initialReview(true);
  const c = await next("C");
  inspectTarget(c.child, "tracked.txt", "C\n");
  c.child.finish("Inspected but forgot to submit.");
  await vi.waitFor(() => expect(c.child.session.prompt).toHaveBeenCalledTimes(2));
  await verify(c.child, {
    reconciliation: [
      {
        reference: "F1",
        disposition: "accepted",
        explanation: "Authorized exception",
        authorization: { by: "Alice", quote: decision },
      },
    ],
  });
  const delivered = await c.pending;
  expect(delivered.structuredContent).toMatchObject({
    results: [
      {
        accepted: [
          {
            reference: "F1",
            title: finding.title,
            blocksAcceptance: true,
            explanation: "Authorized exception",
          },
        ],
      },
    ],
  });
  expect(JSON.stringify(delivered.structuredContent)).not.toContain(decision);
  expect(resultsOf(delivered)[0]).toMatchObject({
    outcome: "verified",
    submissionRecovery: { status: "succeeded" },
  });
  const d = await next("D");
  inspectTarget(d.child, "tracked.txt", "D\n");
  await verify(d.child, { reconciliation: [] });
  await d.pending;
  const e = await next("E", false);
  expect(e.child.session.prompt.mock.calls[0]?.[0]).toContain("Authorized exception");
  inspectTarget(e.child, "tracked.txt", "E\n");
  await submitSuccess(e.child);
  await e.pending;
  expect(latest().result.accepted).toMatchObject([{ reference: "F1", authorization: decision }]);
  const f = await next("F", false);
  inspectTarget(f.child, "tracked.txt", "F\n");
  const tool = reviewerInputsForChild(sdk, f.child).inputs.customTools.find(
    (item) => item.name === "submit_review",
  );
  if (!tool) throw new Error("Missing full submission");
  const reopened = [
    { reference: "F1", currentFinding: 1, newEvidence: "The release exception expired." },
  ];
  const submit = (links: typeof reopened) =>
    tool.execute(
      "full",
      {
        summary: "The release changed",
        findings: [finding],
        reopened: links,
        criteriaCoverage: { status: "complete" },
      } as never,
      undefined,
      undefined,
      undefined as never,
    );
  await expect(submit([])).rejects.toThrow(/new evidence/i);
  await submit(reopened);
  f.child.finish("Reopened F1");
  expect((await f.pending).structuredContent).toMatchObject({ results: [{ reopened }] });
  expect(latest().result.accepted).toBeUndefined();
  expect(latest().result).toMatchObject({ reopened, findingReferences: ["F2"], verdict: "issues" });
});

it("rejects tampered verification records even if both saved copies agree", async () => {
  const { current, next, latest } = await initialReview();
  const c = await next("C");
  inspectTarget(c.child, "tracked.txt", "C\n");
  await verify(c.child, {});
  await c.pending;
  expect(latest().result).toMatchObject({ outcome: "verified" });
  const tamper = (field: string, value: unknown) => {
    const branch = structuredClone(reviewRunEntries(current));
    const entry = branch.at(-1);
    if (entry?.type !== "message" || entry.message.role !== "toolResult")
      throw new Error("Missing result");
    const result = resultsOf(entry.message)[0];
    const record = result.checkpoint as { round: object; result: object };
    if (field === "lastFullCheckpointId") Object.assign(record.round, { [field]: value });
    else if (field === "version") Object.assign(record, { version: value });
    else {
      Object.assign(result, { [field]: value });
      Object.assign(record.result, { [field]: value });
    }
    expect(
      readSavedReviewConversations(branch).conversations[0]?.unavailableReason,
      field,
    ).toBeDefined();
  };
  tamper("version", 3);
  tamper("lastFullCheckpointId", "unrelated");
  tamper("verdict", "pass");
  tamper("outcome", "issues");
  tamper("findingReferences", ["F1"]);
});

it("isolates escalation from a sibling session branch", async () => {
  const { current, next, params } = await initialReview();
  const before = current.manager.getLeafId();
  const c = await next("C");
  inspectTarget(c.child, "tracked.txt", "C\n");
  await verify(c.child, {
    coverage: {
      status: "unbounded",
      checked: "Value",
      excluded: "Callers",
      reason: "Unknown impact",
    },
  });
  await c.pending;
  const after = current.manager.getLeafId();
  if (!before || !after) throw new Error("Missing branch leaves");
  current.manager.branch(before);
  const d = await next("D");
  inspectTarget(d.child, "tracked.txt", "D\n");
  await verify(d.child, {});
  expect(resultsOf(await d.pending)[0]).toMatchObject({ outcome: "verified" });
  current.manager.branch(after);
  await expect(current.invoke("review_run", { mode: "foreground", ...params })).rejects.toThrow(
    /full review/i,
  );
});

it("does not advance on cancellation and retries from the same commit", async () => {
  const { current, latest, original, next } = await initialReview();
  const operation = await current.beginParent();
  const canceled = await next("C");
  operation.abort();
  expect(resultsOf(await canceled.pending)[0]).toMatchObject({ status: "canceled" });
  await current.endParent(true);
  expect(latest().checkpointId).toBe(original.checkpointId);
  const retry = await next("D");
  expect(retry.child.session.prompt.mock.calls[0]?.[0]).toContain(
    `git diff --cached ${original.round?.target.toCommit} --`,
  );
  inspectTarget(retry.child, "tracked.txt", "D\n");
  await verify(retry.child, {});
  expect(resultsOf(await retry.pending)[0]).toMatchObject({ outcome: "verified" });
});

it.each(["missing-context", "empty-delta"])(
  "keeps escalation and F1 despite %s, then allows verification after a full reassessment",
  async (gap) => {
    const { current, original, next, params } = await initialReview();
    const c = await next("C");
    inspectTarget(c.child, "tracked.txt", "C\n");
    const manager = c.child.session.sessionManager;
    await verify(c.child, {
      coverage: {
        status: "unbounded",
        checked: "Replacement",
        excluded: "Dynamic callers",
        reason: "Unknown impact",
      },
    });
    if (gap === "missing-context") {
      vi.spyOn(manager, "getEntries").mockImplementation(() => {
        throw new Error("History unavailable");
      });
    } else {
      vi.spyOn(manager, "getEntries").mockReturnValue(original.entries as never);
      vi.spyOn(manager, "getLeafId").mockReturnValue(original.leafId);
    }
    expect(resultsOf(await c.pending)[0]?.checkpoint).toMatchObject({
      entries: [],
      leafId: original.leafId,
    });
    await expect(current.invoke("review_run", { mode: "foreground", ...params })).rejects.toThrow(
      /full review/i,
    );
    const d = await next("D", false);
    inspectTarget(d.child, "tracked.txt", "D\n");
    await submitSuccess(d.child, "Full assessment", [], [resolved]);
    await d.pending;
    const e = await next("E");
    inspectTarget(e.child, "tracked.txt", "E\n");
    await verify(e.child, { reconciliation: [] });
    expect(resultsOf(await e.pending)[0]).toMatchObject({ outcome: "verified" });
  },
);
