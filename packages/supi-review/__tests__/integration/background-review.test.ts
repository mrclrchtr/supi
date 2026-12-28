import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Theme } from "@earendil-works/pi-coding-agent";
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
import { stateReview } from "../helpers/review-fixtures.ts";

const sdk = vi.hoisted(() => ({ createAgentSession: vi.fn(), createAgentSessionRuntime: vi.fn() }));
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-coding-agent")>()),
  ...sdk,
}));

vi.setConfig({ testTimeout: 30_000 });

const theme = {
  fg: (_color: string, value: string) => value,
  bg: (_color: string, value: string) => value,
  bold: (value: string) => value,
  italic: (value: string) => value,
} as unknown as Theme;

interface RegisteredRenderer {
  renderResult(
    result: unknown,
    options: { expanded: boolean; isPartial: boolean },
    theme: Theme,
    context?: { isError: boolean },
  ): { render(width: number): string[] };
}

let harness: BackgroundHarness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

async function startHarness(review: Record<string, unknown> = {}): Promise<BackgroundHarness> {
  harness = await reviewHarness(sdk, review);
  return harness;
}

describe("Background Review through registered tools", () => {
  it("returns a start handle before Reviewers finish and collects the report once", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha"), task("beta")],
    });
    expect(started.usage).toBeUndefined();
    expect(started.details).toMatchObject({
      mode: "background",
      batchId: expect.any(String),
      reviewerModelId: "test/model",
      tasks: [
        { taskId: "alpha", mode: "change", status: "running" },
        { taskId: "beta", mode: "change", status: "running" },
      ],
      workspaceReceipt: { status: "verified", changedPathCount: 1 },
    });
    expect(text(started)).toContain("agent_result");
    expect(text(started)).not.toContain("Post-Review Policy");
    const batchId = (started.details as { batchId: string }).batchId;

    // An edit after the start returns stays out of the frozen Review Workspace.
    writeFileSync(join(cwd, "tracked.txt"), "edited after start\n");
    await waitForReviewers(current, 2);
    const { inputs } = reviewerInputs(sdk, current, "alpha");
    expect(readFileSync(join(inputs.cwd, "tracked.txt"), "utf8")).toBe("frozen\n");
    expect(reviewWorktrees(cwd)).toHaveLength(1);

    await submitReview(sdk, current, "alpha", [finding]);
    await vi.waitFor(() =>
      expect(current.children.filter((child) => child.session.isStreaming)).toHaveLength(1),
    );
    // One Completion Notice only after the last Review Task is terminal.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(current.pi.messages).toHaveLength(0);

    await submitReview(sdk, current, "beta");
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    const notice = current.pi.messages[0] as { content: string; details: unknown };
    expect(notice.content).toContain(batchId);
    expect(notice.content).not.toContain("Frozen value is wrong");
    expect(notice.content).not.toMatch(/token|usage|cost/i);
    expect(notice.content).not.toContain("test/model");
    expect(notice.details).toMatchObject({
      batchId,
      taskIds: ["alpha", "beta"],
      tasks: [{ modelId: "test/model" }, { modelId: "test/model" }],
    });
    // The Review Workspace is gone before collection.
    expect(reviewWorktrees(cwd)).toHaveLength(0);

    const collected = await current.invoke("agent_result", { batchId });
    const report = text(collected);
    expect(report).toContain("## alpha");
    expect(report).toContain("Verdict: ISSUES");
    expect(report).toContain("## beta");
    expect(report).toContain("Verdict: PASS");
    expect(report).toContain("Frozen value is wrong");
    expect(report).toContain("Workspace receipt: verified");
    expect(report).toContain("live checkout may differ");
    expect(report).toContain("The configured Post-Review Policy is `verify`");
    expect(collected.usage?.totalTokens).toBe(30);
    expect(collected.details).toMatchObject({
      batchId,
      tasks: [{ taskId: "alpha" }, { taskId: "beta" }],
    });

    // Stored start, notice, and collection render through their registered renderers.
    const options = { expanded: true, isPartial: false };
    const render = (component: { render(width: number): string[] }) =>
      component.render(120).join("\n");
    const reviewRun = getTool(current.pi, "review_run") as unknown as RegisteredRenderer;
    expect(render(reviewRun.renderResult(started, options, theme))).toContain(batchId);
    const agentResult = getTool(current.pi, "agent_result") as unknown as RegisteredRenderer;
    expect(render(agentResult.renderResult(collected, options, theme))).toContain("alpha");

    const repeated = await current.invoke("agent_result", { batchId });
    expect(repeated.usage).toBeUndefined();
    expect(text(repeated)).toContain("## alpha");
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
  });

  it("renders a terminal agent_result error as a failed Review with expanded recovery details", async () => {
    const current = await startHarness();
    const agentResult = getTool(current.pi, "agent_result") as unknown as RegisteredRenderer;
    const cleanupWarning = {
      message: "Worktree is locked.",
      workspacePath: "/tmp/frozen-review",
      recoveryCommand: "git worktree remove /tmp/frozen-review",
    };
    const result = {
      isError: true,
      content: [{ type: "text", text: "Background Review failed." }],
      details: {
        ...stateReview,
        runBatchOwner: "supi-review-completion",
        batchId: "failed-batch",
        complete: false,
        terminalFailure: true,
        failureReason: "Packet failed.",
        cleanupWarning,
        results: [],
      },
    };
    const render = (expanded: boolean) =>
      agentResult
        .renderResult(result, { expanded, isPartial: false }, theme, { isError: result.isError })
        .render(120)
        .join("\n");

    const collapsed = render(false);
    expect(collapsed).toContain("Review Failed");
    expect(collapsed).toContain("Workspace release failed");
    expect(collapsed).not.toContain(cleanupWarning.workspacePath);
    const expanded = render(true);
    expect(expanded).toContain("Review Failed");
    expect(expanded).toContain(result.details.failureReason);
    expect(expanded).toContain(cleanupWarning.message);
    expect(expanded).toContain(cleanupWarning.recoveryCommand);
  });

  it("keeps a Foreground Review awaited when mode is foreground", async () => {
    const current = await startHarness();
    const append = vi.fn();
    current.pi.appendUsage = append;
    let returned = false;
    const running = current
      .invoke("review_run", { mode: "foreground", tasks: [task("alpha")] })
      .then((result) => {
        returned = true;
        return result;
      });
    await waitForReviewers(current, 1, running);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(returned).toBe(false);
    await submitReview(sdk, current, "alpha", [finding]);
    const result = await running;
    expect(text(result)).toContain("Verdict: ISSUES");
    expect(text(result)).toContain("The configured Post-Review Policy is `verify`");
    expect(text(result)).toContain("live checkout may differ");
    expect(append.mock.calls).toMatchObject([
      [{ provider: "test", model: "model", usage: { totalTokens: 15 } }],
    ]);
    expect(result.usage).toBeUndefined();
    expect(current.pi.messages).toHaveLength(0);
  });

  it("surfaces a pending Review call failure while waiting for Reviewers", async () => {
    const current = await startHarness();
    const running = current.invoke("review_run", {
      mode: "foreground",
      target: { committed: { from: "missing", to: "HEAD" } },
      tasks: [task("alpha")],
    });
    await expect(waitForReviewers(current, 1, running)).rejects.toThrow(
      "Review Target from does not resolve",
    );
    expect(current.children).toHaveLength(0);
  });

  it.each(["tui", "rpc"] as const)(
    "starts a Background Review by default in %s mode",
    async (mode) => {
      const current = await startHarness();
      Object.assign(current.ctx, { mode });
      const started = await current.invoke("review_run", { tasks: [task("alpha")] });
      expect(started.details).toMatchObject({
        mode: "background",
        tasks: [{ taskId: "alpha", status: "running" }],
      });
      expect(started.usage).toBeUndefined();
    },
  );

  it.each(["print", "json"] as const)(
    "runs a Foreground Review by default in %s mode",
    async (mode) => {
      const current = await startHarness();
      Object.assign(current.ctx, { mode });
      const running = current.invoke("review_run", { tasks: [task("alpha")] });
      await waitForReviewers(current, 1, running);
      await submitReview(sdk, current, "alpha", [finding]);
      const result = await running;
      expect(text(result)).toContain("Verdict: ISSUES");
      expect(result.usage?.totalTokens).toBe(15);
      expect(current.pi.messages).toHaveLength(0);
    },
  );

  it.each(["print", "json"] as const)(
    "rejects an explicit background request in %s mode before any work",
    async (mode) => {
      const current = await startHarness();
      Object.assign(current.ctx, { mode });
      await expect(
        current.invoke("review_run", { mode: "background", tasks: [task("alpha")] }),
      ).rejects.toThrow("Background Review requires TUI or RPC mode.");
      expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
      expect(sdk.createAgentSession).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      name: "invalid input",
      review: {},
      params: { mode: "background", tasks: [] },
      error: "Invalid review execution input.",
    },
    {
      name: "an unresolvable target",
      review: {},
      params: {
        mode: "background",
        target: { committed: { from: "missing", to: "HEAD" } },
        tasks: [task("alpha")],
      },
      error: "Review Target from does not resolve",
    },
    {
      name: "a failed Dependency Bootstrap",
      review: { bootstrapCommand: "exit 3" },
      params: { mode: "background", tasks: [task("alpha")] },
      error: "Configured Dependency Bootstrap failed.",
    },
  ])("fails the call for $name and leaves no batch or Review Workspace", async (example) => {
    const current = await startHarness(example.review);
    await expect(current.invoke("review_run", example.params)).rejects.toThrow(example.error);
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
    expect(current.children).toHaveLength(0);
    expect(sdk.createAgentSession).not.toHaveBeenCalled();
  });

  it("rejects a background start whose launch is not on the active branch", async () => {
    const current = await startHarness();
    const tool = getTool(current.pi, "review_run") as unknown as {
      execute: (...args: unknown[]) => Promise<unknown>;
    };
    await expect(
      tool.execute(
        "unlaunched",
        { mode: "background", tasks: [task("alpha")] },
        undefined,
        undefined,
        current.ctx,
      ),
    ).rejects.toThrow("The background launch is not on the active branch.");
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
    expect(current.children).toHaveLength(0);
  });

  it("records Local Reviewer Replays as a Foreground Review does", async () => {
    const current = await startHarness({ auditEnabled: true });
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha")],
    });
    await waitForReviewers(current, 1);
    await submitReview(sdk, current, "alpha");
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    const audits = readdirSync(join(current.agentDir, "supi-review", "audits")).filter((name) =>
      name.endsWith(".json"),
    );
    expect(audits).toHaveLength(1);
    const collected = await current.invoke("agent_result", {
      batchId: (started.details as { batchId: string }).batchId,
    });
    expect(text(collected)).toContain(`Local replay: ${audits[0]?.replace(/\.json$/, "")}`);
  });
});
