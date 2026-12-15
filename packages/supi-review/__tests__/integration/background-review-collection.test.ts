import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import agentExtension from "@mrclrchtr/supi-agent/extension";
import { getAgentRunRegistry } from "@mrclrchtr/supi-agent-runtime/api";
import { getTool } from "@mrclrchtr/supi-test-utils";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  finding,
  reviewerInputs,
  reviewHarness,
  submitReview,
  task,
  text,
  waitForReviewers,
} from "../helpers/background-review.ts";
import { reviewWorktrees } from "../helpers/git.ts";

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

async function start(ids = ["alpha", "beta"], review: Record<string, unknown> = {}) {
  harness = await reviewHarness(sdk, review);
  const started = await harness.invoke("review_run", {
    mode: "background",
    tasks: ids.map((id) => task(id)),
  });
  await waitForReviewers(harness, ids.length);
  return { current: harness, batchId: (started.details as { batchId: string }).batchId };
}

describe("collecting a Background Review", () => {
  it("returns finished task results before completion without the Post-Review Policy", async () => {
    const { current, batchId } = await start();
    await submitReview(sdk, current, "alpha", [finding]);
    await vi.waitFor(() => expect(current.child("alpha").runtime.dispose).toHaveBeenCalled());

    const partial = await current.invoke("agent_result", { batchId });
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
    expect(text(complete)).toContain("## alpha");
    expect(text(complete)).toContain("The configured Post-Review Policy is `verify`");
    // Usage already reported by the partial collection is not reported again.
    expect(complete.usage?.totalTokens).toBe(15);
  });

  it("spills a long collected report and names where the model continues reading", async () => {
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
      output: { truncated: boolean; fullOutputPath?: string; nextOffset?: number };
    };
    expect(output.truncated).toBe(true);
    expect(output.fullOutputPath).toBeDefined();
    expect(text(collected)).not.toContain("end 8.");
    expect(text(collected)).toContain(
      JSON.stringify({ path: output.fullOutputPath, offset: output.nextOffset }),
    );
    const lines = readFileSync(output.fullOutputPath ?? "", "utf8").split("\n");
    expect(lines.slice((output.nextOffset ?? 1) - 1).join("\n")).toContain("end 8.");
  });

  it("returns the same report to repeated and concurrent collections and reports Usage once", async () => {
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
    expect(new Set(reports).size).toBe(1);
    const tokens = collections.map((result) => result.usage?.totalTokens ?? 0);
    expect(tokens.reduce((sum, value) => sum + value, 0)).toBe(30);
    expect(tokens[2]).toBe(0);
  });

  it("accepts a fallback verdict only after fresh inspection of the frozen change", async () => {
    harness = await reviewHarness(sdk, { recoveryModel: "test/fallback", auditEnabled: true });
    const current = harness;
    writeFileSync(
      join(current.ctx.cwd, ".pi/settings.json"),
      JSON.stringify({ enabledModels: ["test/fallback"] }),
    );
    if (!current.ctx.model) throw new Error("Missing test model");
    const fallback = { ...current.ctx.model, id: "fallback" };
    current.ctx.modelRegistry.getAvailable = () => [fallback];
    const tasks = [
      task("blind"),
      task("inspected"),
      task("outside", "state"),
      task("tracked", "state"),
    ];
    const started = await current.invoke("review_run", { mode: "background", tasks });
    await waitForReviewers(current, tasks.length);
    for (const { id } of tasks) {
      const child = current.child(id);
      if (id === "tracked") child.finish("No report");
      else child.failProvider("Unavailable");
      await vi.waitFor(() => expect(child.session.prompt).toHaveBeenCalledTimes(2));
      expect(child.session.setModel).toHaveBeenCalledWith(fallback);
      expect(child.session.setActiveToolsByName).toHaveBeenLastCalledWith(
        expect.arrayContaining(["read", "submit_review"]),
      );
      function read(path: string, text: string, parallel = false) {
        child.session.messages.push(
          {
            role: "assistant",
            content: [
              { type: "toolCall", id: path, name: "read", arguments: { path } },
              ...(parallel ? [{ type: "toolCall", id: "submit", name: "submit_review" }] : []),
            ],
          },
          {
            role: "toolResult",
            toolName: "read",
            toolCallId: path,
            isError: false,
            content: [{ type: "text", text }],
          },
        );
      }
      if (id === "inspected") read("../target.diff", "@@ -1 +1 @@\n-base\n+frozen");
      if (id === "outside") {
        read("~/other.txt", "Not the workspace");
        read("node_modules/generated.txt", "Not in the index");
        read("tracked.txt", "[Line 1 is 200KB, exceeds 50KB limit. Use bash: ...]");
        read("@tracked.txt", "frozen", true);
      }
      if (id === "tracked") read("@tracked.txt", "frozen");
      await submitReview(sdk, current, id);
    }
    const collected = await current.invoke("agent_result", {
      batchId: (started.details as { batchId: string }).batchId,
      wait: true,
    });
    expect(text(collected)).toMatch(/## blind\n[^#]*Status: failed/);
    expect(text(collected)).toMatch(/## inspected\n[^#]*Verdict: PASS/);
    expect(text(collected)).toMatch(/## outside\n[^#]*Status: failed/);
    expect(text(collected)).toMatch(/## tracked\n[^#]*Verdict: PASS/);
    const directory = join(current.agentDir, "supi-review", "audits");
    const audits = readdirSync(directory).filter((name) => name.endsWith(".json"));
    expect(audits).toHaveLength(tasks.length);
    for (const name of audits) {
      const { trace } = JSON.parse(readFileSync(join(directory, name), "utf8"));
      expect(trace.timeline).toContainEqual(
        expect.objectContaining({ type: "inspection_retry_start", modelId: "test/fallback" }),
      );
      expect(trace.timeline).not.toContainEqual(
        expect.objectContaining({ type: "recovery_turn_start" }),
      );
    }
  });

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
    expect(report).toMatch(/## alpha\n[^#]*Verdict: ISSUES/);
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
