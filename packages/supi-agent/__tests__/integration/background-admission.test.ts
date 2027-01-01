import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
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

describe("delegation admission", () => {
  it("rejects oversized batches before task preflight and reads the live limit on retry", async () => {
    harness = await backgroundHarness(sdk);
    const dir = join(harness.agentDir, "supi");
    await mkdir(dir, { recursive: true });
    const setLimit = (maxConcurrentRuns: number) =>
      writeFile(join(dir, "config.json"), JSON.stringify({ agent: { maxConcurrentRuns } }));
    await setLimit(2);
    await expect(
      harness.invoke("agent_run", { tasks: [task("a"), task("b"), task("a")] }),
    ).rejects.toThrow(/requested 3, available 2 of 2/);
    expect(harness.children).toHaveLength(0);

    await setLimit(16);
    const tasks = Array.from({ length: 9 }, (_, i) => task(`reader-${i}`));
    const started = await harness.invoke("agent_run", { tasks });
    const batchId = started.details.batchId;
    await vi.waitFor(() =>
      expect(harness?.children.filter((child) => child.session.isStreaming)).toHaveLength(9),
    );
    await harness.invoke("agent_cancel", { batchId });
    const result = await harness.invoke("agent_result", { batchId, wait: true });
    expect(result.details).toMatchObject({
      complete: true,
      tasks: tasks.map(({ id }) => ({ taskId: id, status: "canceled" })),
    });
  });

  it("keeps the background handle and collection guidance inline when the task list spills", async () => {
    harness = await backgroundHarness(sdk);
    const dir = join(harness.agentDir, "supi");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "config.json"), JSON.stringify({ agent: { maxConcurrentRuns: 32 } }));
    const tasks = Array.from({ length: 32 }, (_, i) => task(`${i}${"\n".repeat(62)}`));
    const started = await harness.invoke("agent_run", { tasks });
    const text = started.content.find((part) => part.type === "text")?.text ?? "";
    expect(text.split("\n").length).toBeLessThanOrEqual(2_000);
    expect(text).toContain(started.details.batchId);
    expect(text).toContain("agent_result");
    const { fullOutputPath, tasks: progress } = started.details;
    assert(Array.isArray(progress));
    expect(progress).toHaveLength(32);
    assert(typeof fullOutputPath === "string");
    expect(text).toContain(fullOutputPath);
    expect(await readFile(fullOutputPath, "utf8")).toContain(progress[31].conversationId);
  });

  it("admits only one of two competing batches that each need all four slots", async () => {
    harness = await backgroundHarness(sdk);
    const session = harness;
    const outcomes = await Promise.allSettled(
      ["a", "b"].map((prefix) =>
        session.invoke("agent_run", {
          tasks: Array.from({ length: 4 }, (_, i) => task(`${prefix}-${i}`)),
        }),
      ),
    );
    expect(outcomes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find((result) => result.status === "rejected");
    expect(rejected?.reason.message).toMatch(/requested 4, available 0 of 4/);
    await vi.waitFor(() => expect(session.children).toHaveLength(4));
  });

  it("rejects an entire batch when active foreground and background runs fill capacity", async () => {
    harness = await backgroundHarness(sdk);
    const foreground = harness.invoke("agent_run", {
      tasks: [task("foreground")],
      mode: "foreground",
    });
    await harness.invoke("agent_run", { tasks: [task("a"), task("b")] });
    await expect(harness.invoke("agent_run", { tasks: [task("c"), task("d")] })).rejects.toThrow(
      /requested 2, available 1 of 4/,
    );
    await vi.waitFor(() =>
      expect(harness?.children.filter((child) => child.session.isStreaming)).toHaveLength(3),
    );
    harness.child("foreground").finish();
    await foreground;
    const accepted = await harness.invoke("agent_run", { tasks: [task("c"), task("d")] });
    expect(accepted.details.mode).toBe("background");
  });
});
