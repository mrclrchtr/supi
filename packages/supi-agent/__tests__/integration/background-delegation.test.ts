import { getTool } from "@mrclrchtr/supi-test-utils";
import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type RegisteredAgentRunTool, render, theme } from "../helpers/agent-run-fixtures.ts";
import { backgroundHarness, task } from "../helpers/background-harness.ts";

const sdk = vi.hoisted(() => ({ createAgentSession: vi.fn(), createAgentSessionRuntime: vi.fn() }));
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-coding-agent")>()),
  ...sdk,
}));

let harness: Awaited<ReturnType<typeof backgroundHarness>> | undefined;
afterEach(async () => {
  await harness?.close();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("background delegation through registered tools", () => {
  it("collects fast tasks before siblings and reports their Usage only once", async () => {
    harness = await backgroundHarness(sdk);
    const started = await harness.invoke("agent_run", { tasks: [task("fast"), task("slow")] });
    const batchId = started.details.batchId;
    await vi.waitFor(() =>
      expect(harness?.children.filter((child) => child.session.isStreaming)).toHaveLength(2),
    );
    harness.child("fast").finish("Fast result");
    await vi.waitFor(() => expect(harness?.pi.messages).toHaveLength(1));
    const first = await harness.invoke("agent_result", { batchId });
    expect(first.details).toMatchObject({
      complete: false,
      pending: [expect.objectContaining({ taskId: "slow" })],
    });
    const { outputSchema } = getTool(harness.pi, "agent_result") as unknown as {
      outputSchema: TSchema;
    };
    const data = JSON.parse(JSON.stringify(first.structuredContent));
    expect(Value.Check(outputSchema, data)).toBe(true);
    expect(data).toMatchObject({
      kind: "delegation",
      batchId,
      complete: false,
      alreadyCollected: false,
      tasks: [{ taskId: "fast", status: "completed", finalText: "Fast result" }],
      pending: [{ taskId: "slow" }],
    });
    expect(JSON.stringify(data)).not.toMatch(
      /checkpoint|conversationViews|finalTextFull|fullTextPath|recentActivity|taskMetadata|usageReceipt/,
    );
    expect(
      Value.Check(outputSchema, { ...data, tasks: [{ ...data.tasks[0], checkpoint: {} }] }),
    ).toBe(false);
    expect(first.usage?.totalTokens).toBe(15);
    expect(JSON.stringify(first.content)).not.toContain("Already collected");
    const repeated = await harness.invoke("agent_result", { batchId });
    expect(repeated.structuredContent).toMatchObject({ alreadyCollected: true, tasks: data.tasks });
    expect(repeated.usage).toBeUndefined();
    expect(JSON.stringify(repeated.content)).toContain("Already collected; no new Usage.");
    expect(JSON.stringify(repeated.content)).toContain("Fast result");
    expect(JSON.stringify(repeated.content)).toContain("Pending: slow");
    harness.child("slow").finish("Slow result");
    const final = await harness.invoke("agent_result", { batchId, wait: true });
    expect(final.details).toMatchObject({ complete: true });
    expect(final.usage?.totalTokens).toBe(15);
    expect(JSON.stringify(final.content)).not.toContain("Already collected");
    const reread = await harness.invoke("agent_result", { batchId });
    expect(JSON.stringify(reread.content)).toContain("Already collected; no new Usage.");
    expect(JSON.stringify(reread.content)).toContain("All task results are ready.");
    expect(reread.usage).toBeUndefined();
    const tool = getTool(harness.pi, "agent_result") as unknown as Pick<
      RegisteredAgentRunTool,
      "renderResult"
    >;
    for (const expanded of [false, true]) {
      expect(render(tool.renderResult(reread, { expanded, isPartial: false }, theme))).toContain(
        "Already collected; no new Usage.",
      );
    }
  });

  it("streams public task progress matching the registered result schema", async () => {
    harness = await backgroundHarness(sdk);
    const {
      details: { batchId },
    } = await harness.invoke("agent_run", { tasks: [task()] });
    await vi.waitFor(() => expect(harness?.children[0]?.session.isStreaming).toBe(true));
    const tool = getTool(harness.pi, "agent_result");
    const { outputSchema } = tool as unknown as { outputSchema: TSchema };
    const updates: unknown[] = [];
    const waiting = tool.execute(
      "wait",
      { batchId, wait: true },
      undefined,
      (update: { structuredContent: unknown }) => updates.push(update.structuredContent),
      harness.ctx,
    );
    harness.child("one").finish("Done");
    await waiting;
    const progress = JSON.parse(JSON.stringify(updates[0]));
    expect(Value.Check(outputSchema, progress)).toBe(true);
    expect(progress).toMatchObject({
      kind: "delegation-progress",
      batchId,
      totalCount: 1,
      completedCount: 0,
      tasks: [{ taskId: "one" }],
    });
    expect(progress.tasks[0]).not.toHaveProperty("recentActivity");
  });

  it("does not label an empty pending collection as already collected", async () => {
    harness = await backgroundHarness(sdk);
    const start = await harness.invoke("agent_run", { tasks: [task()] });
    const result = await harness.invoke("agent_result", { batchId: start.details.batchId });
    expect(result.details).toMatchObject({ complete: false, tasks: [], alreadyCollected: false });
    expect(JSON.stringify(result.content)).not.toContain("Already collected");
  });
  it("returns a handle before a child finishes and collects its result later", async () => {
    harness = await backgroundHarness(sdk);
    const started = await harness.invoke("agent_run", { tasks: [task()] });
    expect(started.details).toMatchObject({ mode: "background", batchId: expect.any(String) });
    expect(started.usage).toBeUndefined();
    await vi.waitFor(() => expect(harness?.children[0]?.session.isStreaming).toBe(true));
    harness.children[0].finish("Found the tests.");
    await vi.waitFor(() => expect(harness?.pi.messages).toHaveLength(1));
    expect(harness.pi.messages[0]?.content).not.toContain("Found the tests.");
    expect(harness.registry.snapshot().runs[0]?.result?.display?.usageStatus).toBe("uncollected");
    const result = await harness.invoke("agent_result", {
      batchId: (started.details as { batchId: string }).batchId,
    });
    expect(result.content).toEqual([
      expect.objectContaining({ text: expect.stringContaining("Found the tests.") }),
    ]);
    expect(result.usage?.totalTokens).toBe(15);
    expect(harness.registry.snapshot().runs[0]?.result?.display?.usageStatus).toBe("reported");
  });
});
