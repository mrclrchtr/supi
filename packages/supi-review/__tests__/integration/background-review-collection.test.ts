import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import agentExtension from "@mrclrchtr/supi-agent/extension";
import { getAgentRunRegistry } from "@mrclrchtr/supi-agent-runtime/api";
import { getTool } from "@mrclrchtr/supi-test-utils";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import { summarizeReviewBranch } from "../../src/indicator/state.ts";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import {
  finding,
  reviewerInputs,
  reviewHarness,
  reviewRead,
  submitReview,
  task,
  text,
  waitForReviewers,
} from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";
import { flushTasks, pilotRecords } from "../helpers/review-pilot.ts";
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

function expectInspectionReplay(id: string, messages: unknown[]) {
  if (id === "outside") {
    expect(messages.slice(-4)).toMatchObject([
      {
        role: "assistant",
        content: [
          { id: "sibling", name: "read" },
          { id: "submit", name: "submit_review" },
        ],
      },
      {
        role: "toolResult",
        toolCallId: "sibling",
        isError: false,
        content: [{ text: "frozen" }],
      },
      { role: "toolResult", toolCallId: "submit", isError: true },
      { role: "assistant" },
    ]);
  }
  if (id === "failed") {
    expect(messages.at(-4)).toMatchObject({
      role: "toolResult",
      toolCallId: "failed",
      isError: true,
      content: [{ text: "Permission denied" }],
    });
  }
  if (id === "pending") {
    expect(messages.slice(-4, -2)).toMatchObject([
      { role: "assistant", content: [{ id: "pending", name: "read" }] },
      { role: "assistant", content: [{ id: "submit", name: "submit_review" }] },
    ]);
  }
  if (id === "tracked") {
    expect(messages.slice(-6)).toMatchObject([
      { role: "assistant", content: [{ name: "read", id: "read-1" }] },
      {
        role: "toolResult",
        toolCallId: "read-1",
        isError: false,
        content: [{ text: "frozen" }],
      },
      { role: "assistant", content: [{ text: "Checked the tracked file." }] },
      { role: "assistant", content: [{ name: "submit_review", id: "submit" }] },
      { role: "toolResult", toolCallId: "submit", isError: false },
      { role: "assistant" },
    ]);
  }
}

async function start(ids = ["alpha", "beta"], review: Record<string, unknown> = {}) {
  harness = await reviewHarness(sdk, review);
  const started = await harness.invoke("review_run", {
    mode: "background",
    tasks: ids.map((id) => task(id)),
  });
  await waitForReviewers(harness, ids.length);
  return { current: harness, batchId: (started.details as { batchId: string }).batchId };
}

it("projects foreground progress without exposing the assignment or reviewer session", async () => {
  harness = await reviewHarness(sdk);
  const current = harness;
  const tool = getTool(current.pi, "review_run");
  const updates: unknown[] = [];
  const pending = tool.execute(
    "foreground",
    {
      mode: "foreground",
      tasks: [task("alpha")],
      sharedContext: "PRIVATE ASSIGNMENT",
    },
    undefined,
    (update: unknown) => updates.push(update),
    current.ctx,
  );
  await waitForReviewers(current, 1, pending);
  await submitReview(sdk, current, "alpha");
  const result = await pending;
  expect(updates.length).toBeGreaterThan(0);
  for (const update of updates) {
    const data = expectStructuredContent(tool, update);
    expect(data).toMatchObject({ kind: "review-progress", tasks: [{ taskId: "alpha" }] });
    expect(JSON.stringify(data)).not.toContain("PRIVATE ASSIGNMENT");
  }
  expect(expectStructuredContent(tool, result)).toMatchObject({
    complete: true,
    results: [{ assessment: "full", verdict: "pass" }],
  });
});

describe("collecting a Background Review", () => {
  it("returns finished task results before completion without the Post-Review Policy", async () => {
    const { current, batchId } = await start();
    await submitReview(sdk, current, "alpha", [finding]);
    await vi.waitFor(() => expect(current.child("alpha").runtime.dispose).toHaveBeenCalled());

    const partial = await current.invoke("agent_result", { batchId });
    const tool = getTool(current.pi, "agent_result");
    expect(tool).toMatchObject({ exposure: "model-only" });
    expect(expectStructuredContent(tool, partial)).toMatchObject({
      kind: "review",
      batchId,
      complete: false,
      delivery: [{ taskId: "alpha", status: "new" }],
      results: [{ taskId: "alpha", assessment: "full", verdict: "issues" }],
      pending: [{ taskId: "beta" }],
    });
    const report = text(partial);
    expect(report).toContain("still running");
    expect(report).toContain("## alpha");
    expect(report).toContain("Verdict: ISSUES");
    expect(report).toContain("Frozen value is wrong");
    expect(report).toMatch(/## beta\nReview Mode: change\nStatus: running/);
    expect(report).toContain("Workspace receipt: verified");
    expect(report).not.toContain("Post-Review Policy is");
    expect(partial.details).toMatchObject({
      batchId,
      complete: false,
      taskStates: [
        { taskId: "alpha", mode: "change", status: "completed" },
        { taskId: "beta", mode: "change", status: "running" },
      ],
    });
    expect(partial.usage?.totalTokens).toBe(15);

    // The single Completion Notice still covers the whole Review.
    await submitReview(sdk, current, "beta");
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    expect(current.pi.messages[0]).toMatchObject({ details: { taskIds: ["alpha", "beta"] } });

    const complete = await current.invoke("agent_result", { batchId });
    const delivery = [
      { taskId: "alpha", status: "repeat" },
      { taskId: "beta", status: "new" },
    ];
    expect(complete.details.delivery).toEqual(delivery);
    expect(expectStructuredContent(tool, complete)).toMatchObject({
      kind: "review",
      batchId,
      complete: true,
      delivery,
      results: [{ verdict: "issues" }, { verdict: "pass" }],
    });
    expect(text(complete)).toContain("## alpha");
    expect(text(complete)).toContain("The configured Post-Review Policy is `verify`");
    // Usage already reported by the partial collection is not reported again.
    expect(complete.usage?.totalTokens).toBe(15);
  });

  it("indexes the final finding of a long collected report", async () => {
    const { current, batchId } = await start(["alpha"]);
    const long = (index: number) => ({
      ...finding,
      title: `Long finding ${index}`,
      description: `${"detail ".repeat(1_000)}end ${index}.`,
    });
    await submitReview(sdk, current, "alpha", [1, 2, 3, 4, 5, 6, 7, 8].map(long));
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));

    const collected = await current.invoke("agent_result", { batchId });
    const { output } = collected.details as {
      output: { compact: boolean; fullOutputPath: string };
    };
    expect(output.compact).toBe(true);
    expect(text(collected)).toContain(output.fullOutputPath);
    expect(text(collected)).not.toContain("end 8.");
    const range = text(collected).match(/Long finding 8 .*offset=(\d+) limit=(\d+)/);
    expect(range).not.toBeNull();
    const first = Number(range?.[1]) - 1;
    const lines = readFileSync(output.fullOutputPath, "utf8").split("\n");
    expect(lines.slice(first, first + Number(range?.[2])).join("\n")).toContain("end 8.");
  });

  it("preserves assessment facts across repeated and concurrent collections and reports Usage once", async () => {
    const { current, batchId } = await start();
    await submitReview(sdk, current, "alpha", [finding]);
    await submitReview(sdk, current, "beta");
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));

    const concurrent = await Promise.all([
      current.invoke("agent_result", { batchId }, { endTurn: false }),
      current.invoke("agent_result", { batchId }, { endTurn: false }),
    ]);
    await current.endTurn();
    const repeated = await current.invoke("agent_result", { batchId });
    const collections = [...concurrent, repeated];
    const reports = collections.map(text);
    expect(reports[0]).toContain("## alpha");
    expect(reports[2]).not.toBe(reports[0]);
    expect(repeated.details.delivery).toEqual([
      { taskId: "alpha", status: "repeat" },
      { taskId: "beta", status: "repeat" },
    ]);
    const tool = getTool(current.pi, "agent_result");
    const original = expectStructuredContent(tool, concurrent[0]);
    for (const result of collections.slice(1)) {
      expect(expectStructuredContent(tool, result).results).toEqual(original.results);
    }
    const tokens = collections.map((result) => result.usage?.totalTokens ?? 0);
    expect(tokens.reduce((sum, value) => sum + value, 0)).toBe(30);
    expect(tokens[2]).toBe(0);
  });

  it.each([
    { target: task("blind"), pass: false },
    { target: task("inspected"), pass: true },
    { target: task("outside", "state"), pass: false },
    { target: task("tracked", "state"), pass: true },
    { target: task("pending", "state"), pass: false },
    { target: task("failed", "state"), pass: false },
  ])(
    "accepts a fallback verdict only after fresh inspection: $target.id",
    async ({ target, pass }) => {
      const { id } = target;
      harness = await reviewHarness(sdk, { recoveryModel: "test/fallback", auditEnabled: true });
      const current = harness;
      writeFileSync(
        join(current.ctx.cwd, ".pi/settings.json"),
        JSON.stringify({ enabledModels: ["test/fallback"] }),
      );
      if (!current.ctx.model) throw new Error("Missing test model");
      const fallback = { ...current.ctx.model, id: "fallback" };
      current.ctx.modelRegistry.getAvailable = () => [fallback];
      const started = await current.invoke("review_run", { mode: "background", tasks: [target] });
      await waitForReviewers(current, 1);
      const child = current.child(id);
      if (id === "tracked") child.finish("No report");
      else child.failProvider("Unavailable");
      await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
      expect(child.session.setModel).toHaveBeenCalledWith(fallback);
      expect(child.session.setActiveToolsByName).toHaveBeenLastCalledWith(
        expect.arrayContaining(["read", "submit_review"]),
      );
      let reads = 0;
      function read(path: string, text: string) {
        const call = reviewRead(`read-${++reads}`, path);
        child.toolCalls(call);
        child.toolResult(call, [{ type: "text", text }]);
      }
      if (id === "pending") child.toolCalls(reviewRead("pending", "tracked.txt"));
      if (id === "failed") {
        const call = reviewRead("failed", "tracked.txt");
        child.toolCalls(call);
        child.toolResult(call, [{ type: "text", text: "Permission denied" }], true);
      }
      if (id === "inspected") read("../target.diff", "@@ -1 +1 @@\n-base\n+frozen");
      if (id === "outside") {
        read("~/other.txt", "Not the workspace");
        read("@tracked.txt", "Not the indexed tracked.txt");
        read("node_modules/generated.txt", "Not in the index");
        read("tracked.txt", "[Line 1 is 200KB, exceeds 50KB limit. Use bash: ...]");
      }
      if (id === "tracked") {
        read("tracked.txt", "frozen");
        child.bill("Checked the tracked file.");
      }
      const sibling =
        id === "outside"
          ? { sibling: reviewRead("sibling", "tracked.txt"), text: "frozen" }
          : undefined;
      await submitReview(sdk, current, id, sibling);
      const collected = await current.invoke("agent_result", {
        batchId: (started.details as { batchId: string }).batchId,
        wait: true,
      });
      expect(text(collected)).toContain(pass ? "Verdict: PASS" : "Status: failed");
      const directory = join(current.agentDir, "supi-review", "audits");
      const audits = readdirSync(directory).filter((name) => name.endsWith(".json"));
      expect(audits).toHaveLength(1);
      const { trace, messages } = JSON.parse(readFileSync(join(directory, audits[0]!), "utf8"));
      expectInspectionReplay(id, messages);
      expect(trace.timeline).toContainEqual(
        expect.objectContaining({ type: "inspection_retry_start", modelId: "test/fallback" }),
      );
      expect(trace.timeline).not.toContainEqual(
        expect.objectContaining({ type: "recovery_turn_start" }),
      );
    },
  );

  it("reports failed and stopped tasks beside completed ones with Usage counted once", async () => {
    const { current, batchId } = await start(["alpha", "beta", "gamma"]);
    await submitReview(sdk, current, "alpha", [finding]);
    const beta = current.child("beta");
    beta.fail();
    // Without Target Evidence or a fallback, beta must finish without retrying.
    await vi.waitFor(() => expect(beta.runtime.dispose).toHaveBeenCalled());
    expect(beta.session.prompt).toHaveBeenCalledTimes(1);
    const gamma = current.child("gamma");
    gamma.bill("Inspecting.");
    const registry = getAgentRunRegistry(current.pi);
    const run = registry
      .snapshot()
      .runs.find((entry) => entry.batchId === batchId && entry.taskId === "gamma");
    await expect(registry.stop(run?.runKey as string)).resolves.toBe("accepted");

    const collected = await current.invoke("agent_result", { batchId, wait: true });
    const report = text(collected);
    expect(report).toContain("# Review Finished");
    expect(report).toMatch(/alpha.*Verdict: ISSUES/);
    expect(report).toMatch(/## beta\n[^#]*Status: failed/);
    expect(report).toMatch(/## gamma\n[^#]*Status: canceled/);
    expect(report).toContain("Some Review Tasks did not complete.");
    expect(collected.details).toMatchObject({
      tasks: [
        { taskId: "alpha", status: "completed" },
        { taskId: "beta", status: "failed" },
        { taskId: "gamma", status: "canceled" },
      ],
    });
    expect(collected.usage?.totalTokens).toBe(45);
    const repeated = await current.invoke("agent_result", { batchId });
    expect(repeated.usage).toBeUndefined();
  });

  it("explains provider model failures without disclosing provider text", async () => {
    const { current, batchId } = await start(["retired", "missing", "unknown"]);
    current
      .child("retired")
      .failProvider('400 {"code":"ModelDeprecated","message":"private prompt"}');
    current.child("missing").failProvider("model_not_found: private path");
    current.child("unknown").failProvider("private details");

    const collected = await current.invoke("agent_result", { batchId, wait: true });
    expect(text(collected)).toMatch(/Reason: .*ModelDeprecated.*another model/i);
    expect(collected.details).toMatchObject({
      results: [
        { status: "failed", failureReason: expect.stringContaining("ModelDeprecated") },
        { status: "failed", failureReason: expect.stringMatching(/model not found/i) },
        { status: "failed", diagnostics: { lastAssistantErrorText: "provider error" } },
      ],
    });
    expect(JSON.stringify(collected)).not.toMatch(/private (prompt|path|details)/);
  });

  it("reports a neutral evidence reason when a fresh Reviewer fails without evidence", async () => {
    const { current, batchId } = await start(["alpha"]);
    const alpha = current.child("alpha");
    alpha.finish("No report");
    await vi.waitFor(() => expect(alpha.runtime.dispose).toHaveBeenCalled());
    expect(alpha.session.prompt).toHaveBeenCalledTimes(1);

    const collected = await current.invoke("agent_result", { batchId, wait: true });
    const report = text(collected);
    expect(report).toContain("Status: failed (missing-structured-output)");
    expect(report).toMatch(/Reason: .*Target Evidence/i);
    const failureReason = (collected.details as { results?: Array<{ failureReason?: string }> })
      .results?.[0]?.failureReason;
    expect(failureReason).toMatch(/Target Evidence/i);
    expect(failureReason).toMatch(/indexed regular file/i);
    expect(failureReason).not.toMatch(/follow-up/i);
  });

  it("isolates extras without fallback", async () => {
    harness = await reviewHarness(sdk, {
      additionalReviewers: [{ model: "test/free" }],
      recoveryModel: "test/paid",
    });
    const current = harness;
    const cwd = current.ctx.cwd;
    writeFileSync(
      join(cwd, ".pi/settings.json"),
      JSON.stringify({ enabledModels: ["test/free", "test/paid"] }),
    );
    const model = current.ctx.model;
    if (!model) throw new Error("Missing test model");
    current.ctx.modelRegistry.getAvailable = () => ["free", "paid"].map((id) => ({ ...model, id }));
    const from = git(cwd, "rev-parse", "HEAD").trim();
    git(cwd, "commit", "-am", "change");
    const target = { committed: { from, to: git(cwd, "rev-parse", "HEAD").trim() } };
    const main = await current.invoke("review_run", { target, tasks: [task("primary")] });
    const extra = await current.invoke("review_run", {
      target,
      additionalReviewer: 1,
      tasks: [task("extra")],
    });
    await waitForReviewers(current, 2);
    await submitReview(sdk, current, "primary");
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    expect(current.pi.messages[0]).toMatchObject({
      details: { batchId: (main.details as { batchId: string }).batchId },
    });
    const primaryId = (main.details as { batchId: string }).batchId;
    await current.invoke("agent_result", { batchId: primaryId });
    const primary = summarizeReviewBranch(current.manager.getBranch()).latest;
    expect(primary).toBeDefined();
    const child = current.child("extra");
    child.failProvider("ModelAccessDenied: private account");
    const result = await current.invoke("agent_result", {
      batchId: (extra.details as { batchId: string }).batchId,
      wait: true,
    });
    expect(result.details).toMatchObject({
      results: [
        {
          modelId: "test/free",
          status: "failed",
          failureReason: expect.stringMatching(/access denied/i),
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("private account");
    expect(child.session.setModel).not.toHaveBeenCalled();
    expect(child.session.prompt).toHaveBeenCalledTimes(1);
    const next = await current.invoke("review_run", {
      target,
      additionalReviewer: 1,
      tasks: [task("second")],
    });
    const batchId = (next.details as { batchId: string }).batchId;
    await waitForReviewers(current, 1);
    await submitReview(sdk, current, "second", [finding]);
    const opinion = await current.invoke("agent_result", { batchId, wait: true });
    expect(opinion.details).toMatchObject({
      secondOpinion: true,
      results: [{ status: "completed" }],
    });
    expect(opinion.details).not.toHaveProperty("results.0.checkpoint");
    expect(opinion.details.verificationUnavailable).toMatch(/second opinions/i);
    expect(text(opinion)).toContain('kind="second-opinion"');
    expect(text(opinion)).toContain('policy="verify"');
    expect(text(opinion)).not.toContain("review_feedback");
    const summary = summarizeReviewBranch(current.manager.getBranch());
    expect(summary.collected.has(batchId)).toBe(true);
    expect(summary.latest).toEqual(primary);
  });

  it("assesses a standalone second opinion after the primary finding was fixed", async () => {
    harness = await reviewHarness(sdk, {
      additionalReviewers: [{ model: "test/free" }],
      pilotEnabled: true,
      postReviewPolicy: "verify-and-fix",
    });
    const current = harness;
    const cwd = current.ctx.cwd;
    const model = current.ctx.model;
    if (!model) throw new Error("Missing test model");
    current.ctx.modelRegistry.getAvailable = () => [{ ...model, id: "free" }];
    writeFileSync(join(cwd, ".pi/settings.json"), JSON.stringify({ enabledModels: ["test/free"] }));
    const from = git(cwd, "rev-parse", "HEAD");
    git(cwd, "commit", "-am", "change");
    const target = { committed: { from, to: git(cwd, "rev-parse", "HEAD") } };
    const main = await current.invoke("review_run", { target, tasks: [task("primary")] });
    const extra = await current.invoke("review_run", {
      target,
      additionalReviewer: 1,
      tasks: [task("extra")],
    });
    await waitForReviewers(current, 2);
    const assess = async (batchId: string, taskId: string, relevance: string) => {
      await submitReview(sdk, current, taskId, [finding]);
      const report = await current.invoke("agent_result", { batchId, wait: true });
      const { executionId } = report.details as { executionId: string };
      expect(text(report)).toContain('policy="verify-and-fix"');
      expect(text(report)).toContain("review_feedback");
      expect(text(report)).toContain(JSON.stringify(executionId));
      const assessments = [{ taskId, findingPosition: 0, correctness: "confirmed", relevance }];
      const feedback = await current.invoke("review_feedback", { executionId, assessments });
      expect(feedback.structuredContent).toMatchObject({ executionId, recorded: assessments });
      return executionId;
    };
    const primaryId = await assess(
      (main.details as { batchId: string }).batchId,
      "primary",
      "relevant",
    );
    const primary = summarizeReviewBranch(current.manager.getBranch()).latest;
    expect(primary).toBeDefined();
    writeFileSync(join(cwd, "tracked.txt"), "fixed\n");
    expect(
      readFileSync(join(reviewerInputs(sdk, current, "extra").inputs.cwd, "tracked.txt"), "utf8"),
    ).toBe("frozen\n");
    const batchId = (extra.details as { batchId: string }).batchId;
    expect(await assess(batchId, "extra", "no-longer-applicable")).not.toBe(primaryId);
    const repeated = await current.invoke("agent_result", { batchId });
    expect(repeated.details).toMatchObject({ complete: true, secondOpinion: true });
    expect(text(repeated)).not.toContain("review_feedback");
    expect(summarizeReviewBranch(current.manager.getBranch()).latest).toEqual(primary);
  });

  it("requires a pinned target and bounds an extra reviewer session", async () => {
    harness = await reviewHarness(sdk, {
      additionalReviewers: [{ model: "test/free", timeoutSeconds: 1 }],
    });
    const current = harness;
    const cwd = current.ctx.cwd;
    const model = current.ctx.model;
    if (!model) throw new Error("Missing test model");
    current.ctx.modelRegistry.getAvailable = () => [{ ...model, id: "free" }];
    writeFileSync(join(cwd, ".pi/settings.json"), JSON.stringify({ enabledModels: ["test/free"] }));
    const request = { additionalReviewer: 1, tasks: [task("extra")] };
    await expect(current.invoke("review_run", request)).rejects.toThrow(/full committed/);
    const from = git(cwd, "rev-parse", "HEAD");
    git(cwd, "commit", "-am", "change");
    const target = { committed: { from, to: git(cwd, "rev-parse", "HEAD") } };
    await expect(
      current.invoke("review_run", { ...request, target, additionalReviewer: 2 }),
    ).rejects.toThrow(/slot 2/);
    expect(current.children).toHaveLength(0);
    const extra = await current.invoke("review_run", { ...request, target });
    const result = await current.invoke("agent_result", {
      batchId: (extra.details as { batchId: string }).batchId,
      wait: true,
    });
    expect(result.details).toMatchObject({
      results: [{ modelId: "test/free", status: "timeout", timeoutMs: 1000 }],
    });
  });

  it("runs two Reviews in separate workspaces with separate notices and collections", async () => {
    const { current, batchId: first } = await start(["alpha"]);
    const second = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("beta")],
    });
    const secondId = (second.details as { batchId: string }).batchId;
    await waitForReviewers(current, 2);
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(2);
    expect(reviewerInputs(sdk, current, "alpha").inputs.cwd).not.toBe(
      reviewerInputs(sdk, current, "beta").inputs.cwd,
    );

    await submitReview(sdk, current, "beta", [finding]);
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    expect(current.pi.messages[0]).toMatchObject({ details: { batchId: secondId } });
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(1);
    const collected = await current.invoke("agent_result", { batchId: secondId });
    expect(text(collected)).toContain("## beta");
    expect(text(collected)).not.toContain("## alpha");

    await submitReview(sdk, current, "alpha");
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(2));
    expect(current.pi.messages[1]).toMatchObject({ details: { batchId: first } });
    const firstReport = await current.invoke("agent_result", { batchId: first });
    expect(text(firstReport)).toContain("## alpha");
    expect(firstReport.usage?.totalTokens).toBe(15);
  });

  it("does not count Reviewer Runs against the Agent Run capacity limit", async () => {
    harness = await reviewHarness(
      sdk,
      {},
      {
        extensions: [agentExtension],
        config: { agent: { maxConcurrentRuns: 1 } },
      },
    );
    const current = harness;
    await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha"), task("beta")],
    });
    await waitForReviewers(current, 2);
    const delegated = await current.invoke("agent_run", {
      tasks: [{ id: "one", new: { profile: "explore" }, instructions: "Inspect one module." }],
    });
    expect(delegated.details).toMatchObject({ mode: "background" });
    await waitForReviewers(current, 3);
  });

  it("blocks with wait until every task is terminal and streams per-task state", async () => {
    const { current, batchId } = await start();
    await submitReview(sdk, current, "alpha");
    await vi.waitFor(() => expect(current.child("alpha").runtime.dispose).toHaveBeenCalled());

    const updates: { details?: unknown }[] = [];
    let returned = false;
    const tool = getTool(current.pi, "agent_result") as unknown as {
      execute: (...args: unknown[]) => Promise<{ content: { type: string; text?: string }[] }>;
    };
    const waiting = tool
      .execute(
        "wait",
        { batchId, wait: true },
        undefined,
        (update: { details?: unknown }) => updates.push(update),
        current.ctx,
      )
      .then((result) => {
        returned = true;
        return result;
      });
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    expect(expectStructuredContent(tool, updates[0])).toMatchObject({
      kind: "review-progress",
      batchId,
    });
    expect(updates[0]?.details).toMatchObject({
      batchId,
      complete: false,
      taskStates: [
        { taskId: "alpha", status: "completed" },
        { taskId: "beta", status: "running" },
      ],
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(returned).toBe(false);

    await submitReview(sdk, current, "beta");
    const collected = await waiting;
    expect(text(collected)).toContain("# Review Finished");
    expect(text(collected)).toContain("## beta");
  });
});

describe("measuring a Background Review", () => {
  it("records settlement without collection and exposes one identity on start and saved session", async () => {
    let clock = 10_000;
    harness = await reviewHarness(sdk, {}, { persistentParent: true, pilot: { now: () => clock } });
    const current = harness;
    const cwd = current.ctx.cwd;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha"), task("beta")],
    });
    const startedDetails = started.details as { batchId: string; executionId?: string };
    expect(startedDetails.executionId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    await waitForReviewers(current, 2);
    clock = 20_000;
    await submitReview(sdk, current, "alpha", [finding]);
    await vi.waitFor(() => expect(current.child("alpha").runtime.dispose).toHaveBeenCalled());
    await flushTasks();
    clock = 35_000;
    await submitReview(sdk, current, "beta");
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));

    // No agent_result collection happened: settlement is already persisted in the owning session.
    const records = pilotRecords(current.manager.getBranch());
    expect(records.map((record) => record.kind)).toEqual(["review-start", "review-completion"]);
    const [start, completion] = records;
    if (start?.kind !== "review-start" || completion?.kind !== "review-completion") {
      throw new Error("Missing pilot records.");
    }
    expect(start).toMatchObject({
      executionId: startedDetails.executionId,
      startedAt: new Date(10_000).toISOString(),
      delivery: "background",
      reviewer: { modelId: "test/model", requestedThinkingLevel: "max" },
      tasks: [
        { taskId: "alpha", mode: "change", profile: null },
        { taskId: "beta", mode: "change", profile: null },
      ],
    });
    expect(completion).toMatchObject({
      executionId: startedDetails.executionId,
      startedAt: new Date(10_000).toISOString(),
      settledAt: new Date(35_000).toISOString(),
      durationMs: 25_000,
      delivery: "background",
      projectKey: start.projectKey,
      status: "completed",
      reviewer: {
        modelId: "test/model",
        requestedThinkingLevel: "max",
        effectiveThinkingLevel: "off",
      },
      tasks: [
        {
          taskId: "alpha",
          status: "completed",
          durationMs: 10_000,
          verdict: "issues",
          findings: [{ position: 0, blocksAcceptance: true, impact: "medium" }],
        },
        { taskId: "beta", status: "completed", durationMs: 25_000, verdict: "pass" },
      ],
    });

    // A delayed reader adds no elapsed time and the saved session feeds the local report once.
    clock = 999_000;
    const report = readReviewPilotReport({ sessionsDir: join(cwd, "sessions") });
    expect(report.coverage).toMatchObject({ records: 2, completionsWithoutStart: 0 });
    expect(report.reviews).toMatchObject({
      starts: 1,
      completions: 1,
      missingCompletions: 0,
      status: { completed: 1, failed: 0, canceled: 0 },
      runtimeMs: { samples: 1, medianMs: 25_000, p90Ms: 25_000 },
    });
    expect(report.tasks).toMatchObject({
      total: 2,
      status: { completed: 2, failed: 0, canceled: 0, timeout: 0 },
      outcomes: { clean: 1, findings: 1, incomplete: 0, failed: 0, canceled: 0, timeout: 0 },
      runtimeMs: { samples: 2, medianMs: 17_500, p90Ms: 25_000 },
    });
    const group = report.tasks.comparisons.find((entry) => entry.comparison.mode === "change");
    expect(group).toMatchObject({
      comparison: {
        modelId: "test/model",
        effectiveThinkingLevel: "off",
        profile: null,
        mode: "change",
      },
      total: 2,
      context: { deliveries: { background: 1 }, requestedThinkingLevels: { max: 2 } },
    });
    expect(JSON.stringify(report)).not.toContain(cwd);
    expect(JSON.stringify(report)).not.toContain("Review alpha carefully.");
  });

  it("keeps one identity and timing across partial, concurrent and repeated collections", async () => {
    let clock = 10_000;
    harness = await reviewHarness(sdk, {}, { persistentParent: true, pilot: { now: () => clock } });
    const current = harness;
    const cwd = current.ctx.cwd;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha"), task("beta")],
    });
    const batchId = (started.details as { batchId: string }).batchId;
    const executionId = (started.details as { executionId?: string }).executionId;
    await waitForReviewers(current, 2);
    clock = 20_000;
    await submitReview(sdk, current, "alpha", [finding]);
    await vi.waitFor(() => expect(current.child("alpha").runtime.dispose).toHaveBeenCalled());
    await flushTasks();

    const partial = await current.invoke("agent_result", { batchId }, { endTurn: false });
    expect(text(partial)).toContain("still running");
    expect(partial.details).toMatchObject({ batchId, complete: false });
    expect(pilotRecords(current.manager.getBranch()).map((record) => record.kind)).toEqual([
      "review-start",
    ]);

    clock = 30_000;
    await submitReview(sdk, current, "beta");
    // Confirm the partial collection before waiting for the remaining task's notice.
    await current.endTurn();
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    // A delayed reader and repeated collections add no elapsed time or new observations.
    clock = 4_000_000;
    const concurrent = await Promise.all([
      current.invoke("agent_result", { batchId }, { endTurn: false }),
      current.invoke("agent_result", { batchId }, { endTurn: false }),
    ]);
    await current.endTurn();
    const repeated = await current.invoke("agent_result", { batchId });
    const collections = [partial, ...concurrent, repeated];
    for (const collected of collections.slice(1)) {
      expect(collected.details).toMatchObject({ batchId, complete: true, executionId });
    }
    expect(repeated.details.delivery).toMatchObject([{ status: "repeat" }, { status: "repeat" }]);
    expect(partial.usage?.totalTokens).toBe(15);
    expect(
      collections.slice(1).reduce((total, result) => total + (result.usage?.totalTokens ?? 0), 0),
    ).toBe(15);
    expect(repeated.usage).toBeUndefined();
    expect(pilotRecords(current.manager.getBranch()).map((record) => record.kind)).toEqual([
      "review-start",
      "review-completion",
    ]);

    const report = readReviewPilotReport({ sessionsDir: join(cwd, "sessions") });
    expect(report.coverage).toMatchObject({
      records: 2,
      duplicatesSkipped: 0,
      completionsWithoutStart: 0,
    });
    expect(report.reviews).toMatchObject({
      starts: 1,
      completions: 1,
      missingCompletions: 0,
      runtimeMs: { samples: 1, medianMs: 20_000, p90Ms: 20_000 },
    });
    expect(report.tasks).toMatchObject({
      total: 2,
      runtimeMs: { samples: 2, medianMs: 15_000, p90Ms: 20_000 },
    });
  });

  it("keeps concurrent Reviews on identical targets separate in the saved report", async () => {
    let clock = 10_000;
    harness = await reviewHarness(sdk, {}, { persistentParent: true, pilot: { now: () => clock } });
    const current = harness;
    const cwd = current.ctx.cwd;
    const first = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha")],
    });
    const second = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("beta")],
    });
    const firstDetails = first.details as { batchId: string; executionId?: string };
    const secondDetails = second.details as { batchId: string; executionId?: string };
    expect(firstDetails.executionId).toBeDefined();
    expect(secondDetails.executionId).toBeDefined();
    expect(firstDetails.executionId).not.toBe(secondDetails.executionId);
    await waitForReviewers(current, 2);

    clock = 20_000;
    await submitReview(sdk, current, "alpha", [finding]);
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    clock = 30_000;
    await submitReview(sdk, current, "beta");
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(2));

    const records = pilotRecords(current.manager.getBranch());
    const starts = records.filter((record) => record.kind === "review-start");
    const completions = records.filter((record) => record.kind === "review-completion");
    expect(starts).toHaveLength(2);
    expect(completions).toHaveLength(2);
    for (const start of starts) {
      const matching = completions.filter((record) => record.executionId === start.executionId);
      expect(matching).toHaveLength(1);
      expect(matching[0]?.tasks.map((entry) => entry.taskId)).toEqual(
        start.tasks.map((entry) => entry.taskId),
      );
      expect(matching[0]?.projectKey).toBe(start.projectKey);
    }
    expect(starts[0]?.projectKey).toBe(starts[1]?.projectKey);
    const alphaCompletion = completions.find((record) => record.tasks[0]?.taskId === "alpha");
    const betaCompletion = completions.find((record) => record.tasks[0]?.taskId === "beta");
    expect(alphaCompletion).toMatchObject({
      executionId: firstDetails.executionId,
      durationMs: 10_000,
      tasks: [{ taskId: "alpha", durationMs: 10_000, status: "completed" }],
    });
    expect(betaCompletion).toMatchObject({
      executionId: secondDetails.executionId,
      durationMs: 20_000,
      tasks: [{ taskId: "beta", durationMs: 20_000, status: "completed" }],
    });

    const report = readReviewPilotReport({ sessionsDir: join(cwd, "sessions") });
    expect(report.reviews).toMatchObject({
      starts: 2,
      completions: 2,
      missingCompletions: 0,
      runtimeMs: { samples: 2, medianMs: 15_000, p90Ms: 20_000 },
    });
    expect(report.tasks).toMatchObject({ total: 2, outcomes: { clean: 1, findings: 1 } });
    const group = report.tasks.comparisons.find((entry) => entry.comparison.mode === "change");
    expect(group).toMatchObject({
      total: 2,
      runtimeMs: { samples: 2, medianMs: 15_000, p90Ms: 20_000 },
      context: { deliveries: { background: 2 }, requestedThinkingLevels: { max: 2 } },
    });
  });

  it("keeps delivery, Usage and collection unchanged when pilot persistence fails", async () => {
    let clock = 10_000;
    harness = await reviewHarness(sdk, {}, { persistentParent: true, pilot: { now: () => clock } });
    const current = harness;
    const cwd = current.ctx.cwd;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha"), task("beta")],
    });
    const batchId = (started.details as { batchId: string }).batchId;
    const executionId = (started.details as { executionId?: string }).executionId;
    await waitForReviewers(current, 2);
    vi.spyOn(current.manager, "appendCustomEntry").mockImplementation(() => {
      throw new Error("Session storage is unavailable.");
    });
    clock = 20_000;
    await submitReview(sdk, current, "alpha", [finding]);
    await vi.waitFor(() => expect(current.child("alpha").runtime.dispose).toHaveBeenCalled());
    await flushTasks();
    clock = 30_000;
    await submitReview(sdk, current, "beta");
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    expect(current.turnsStarted).toBe(1);

    const records = pilotRecords(current.manager.getBranch());
    expect(records.map((record) => record.kind)).toEqual(["review-start"]);
    const collected = await current.invoke("agent_result", { batchId, wait: true });
    expect(collected.details).toMatchObject({ batchId, complete: true, executionId });
    expect(collected.usage?.totalTokens).toBe(30);
    expect(text(collected)).toContain("Frozen value is wrong");
    const report = readReviewPilotReport({ sessionsDir: join(cwd, "sessions") });
    expect(report.reviews).toMatchObject({
      starts: 1,
      completions: 0,
      missingCompletions: 1,
      status: { completed: 0, failed: 0, canceled: 0 },
    });
  });
});
