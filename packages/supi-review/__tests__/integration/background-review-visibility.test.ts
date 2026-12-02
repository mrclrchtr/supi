import agentExtension from "@mrclrchtr/supi-agent/extension";
import { getAgentRunRegistry } from "@mrclrchtr/supi-agent-runtime/api";
import { footerContributions } from "@mrclrchtr/supi-core/footer-registry";
import { type SettingsModule, SUPI_SETTINGS_COLLECT_EVENT } from "@mrclrchtr/supi-core/settings";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  finding,
  reviewHarness,
  submitReview,
  task,
  waitForReviewers,
} from "../helpers/background-review.ts";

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
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const STATUS_KEY = "supi-review";

/** The Review Indicator's status fallback text; empty once it is cleared. */
function statusLine(current: BackgroundHarness): string {
  const calls = vi
    .mocked(current.ctx.ui.setStatus)
    .mock.calls.filter(([key]) => key === STATUS_KEY);
  return (calls.at(-1)?.[1] as string | undefined) ?? "";
}

async function startReview(current: BackgroundHarness, ids: string[]) {
  const started = await current.invoke("review_run", {
    mode: "background",
    tasks: ids.map((id) => task(id)),
  });
  return (started.details as { batchId: string }).batchId;
}

/** Collect a Background Review the way Pi runs it: the tool_result hook sees it before storage. */
async function collect(current: BackgroundHarness, batchId: string) {
  const result = await current.invoke("agent_result", { batchId });
  await current.pi.emit(
    "tool_result",
    { type: "tool_result", toolName: "agent_result", details: result.details },
    current.ctx,
  );
}

const collectionTools = (current: BackgroundHarness) =>
  current.pi.getActiveTools().filter((name) => name === "agent_result" || name === "agent_cancel");

function reviewSettings(current: BackgroundHarness): SettingsModule {
  const modules: SettingsModule[] = [];
  current.pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, {
    add: (module: SettingsModule) => modules.push(module),
  });
  const review = modules.find((module) => module.id === "review");
  if (!review) throw new Error("Missing Review settings.");
  return review;
}

describe("the Review Indicator", () => {
  it("counts finished tasks across running Reviews, then shows the uncollected Reviews", async () => {
    harness = await reviewHarness(sdk);
    const current = harness;
    const emitted = vi.mocked(current.pi.events.emit);
    await startReview(current, ["alpha", "beta"]);
    await waitForReviewers(current, 2);
    expect(statusLine(current)).toContain("review 0/2");
    // The session is free while the Review runs: no working indicator stays open.
    const working = (name: string) =>
      emitted.mock.calls.filter(([channel]) => channel === name).length;
    expect(working("supi:working:start")).toBe(working("supi:working:end"));

    await submitReview(sdk, current, "alpha");
    await vi.waitFor(() => expect(statusLine(current)).toContain("review 1/2"));

    await startReview(current, ["gamma"]);
    await waitForReviewers(current, 2);
    await vi.waitFor(() => expect(statusLine(current)).toContain("2 reviews 1/3"));

    await submitReview(sdk, current, "beta");
    await vi.waitFor(() => expect(statusLine(current)).toContain("review 0/1"));
    expect(statusLine(current)).not.toContain("2 reviews");

    await submitReview(sdk, current, "gamma");
    await vi.waitFor(() => expect(statusLine(current)).toBe("2 reviews ready"));
  });

  it("sets static text in RPC mode and re-sends it only when it changes", async () => {
    harness = await reviewHarness(sdk);
    const current = harness;
    Object.assign(current.ctx, { mode: "rpc" });
    const statusCalls = () =>
      vi.mocked(current.ctx.ui.setStatus).mock.calls.filter(([key]) => key === STATUS_KEY);
    await startReview(current, ["alpha", "beta"]);
    await waitForReviewers(current, 2);
    expect(statusLine(current)).toBe("review 0/2");
    const before = statusCalls().length;
    // Several spinner frames pass; an RPC client receives no event while nothing changes.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(statusCalls()).toHaveLength(before);

    await submitReview(sdk, current, "alpha");
    await vi.waitFor(() => expect(statusLine(current)).toBe("review 1/2"));
    expect(statusCalls()).toHaveLength(before + 1);

    await submitReview(sdk, current, "beta");
    await vi.waitFor(() => expect(statusLine(current)).toBe("review ready"));
  });

  it("shows the Task Verdict counts of the collected Review and rebuilds them from the branch", async () => {
    harness = await reviewHarness(sdk);
    const current = harness;
    const batchId = await startReview(current, ["alpha", "beta"]);
    await waitForReviewers(current, 2);
    await submitReview(sdk, current, "alpha", [finding]);
    await submitReview(sdk, current, "beta");
    await vi.waitFor(() => expect(statusLine(current)).toBe("review ready"));

    await collect(current, batchId);
    expect(statusLine(current)).toBe("review ✗1 ✓1");

    // A reload starts a new extension instance; the stored collection restores the indicator.
    vi.mocked(current.ctx.ui.setStatus).mockClear();
    await current.pi.emit(
      "session_shutdown",
      { type: "session_shutdown", reason: "reload" },
      current.ctx,
    );
    expect(statusLine(current)).toBe("");
    await current.pi.emit(
      "session_start",
      { type: "session_start", reason: "reload" },
      current.ctx,
    );
    expect(statusLine(current)).toBe("review ✗1 ✓1");
  });

  it("shows nothing for a Review stopped before any Task Verdict", async () => {
    harness = await reviewHarness(sdk);
    const current = harness;
    const batchId = await startReview(current, ["alpha"]);
    await waitForReviewers(current, 1);
    expect(statusLine(current)).toContain("review 0/1");
    await current.invoke("agent_cancel", { batchId });
    await vi.waitFor(() => expect(statusLine(current)).toBe(""));
  });

  it("hides the whole entry while the footer indicator setting is off", async () => {
    harness = await reviewHarness(sdk);
    const current = harness;
    await reviewSettings(current).apply({
      scope: "project",
      cwd: current.ctx.cwd,
      fieldKey: "footerIndicator",
      action: { kind: "set", value: "off" },
    });
    await startReview(current, ["alpha"]);
    await waitForReviewers(current, 1);
    expect(statusLine(current)).toBe("");
    expect(footerContributions.getAll().map((entry) => entry.key)).not.toContain(STATUS_KEY);
  });

  it("marks terminal Reviewer Usage as uncollected in /agents until the first stored collection", async () => {
    harness = await reviewHarness(sdk);
    const current = harness;
    const batchId = await startReview(current, ["alpha", "beta"]);
    await waitForReviewers(current, 2);
    const registry = getAgentRunRegistry(current.pi as never);
    const alpha = () =>
      registry.snapshot().runs.find((run) => run.batchId === batchId && run.taskId === "alpha")
        ?.result?.display;

    await submitReview(sdk, current, "alpha", [finding]);
    await vi.waitFor(() => expect(alpha()?.usageStatus).toBe("uncollected"));
    // The Reviewer's own display details survive the Usage marker.
    expect(alpha()).toMatchObject({ verdict: "issues", findingCount: 1 });

    await current.invoke("agent_result", { batchId });
    expect(alpha()?.usageStatus).toBe("reported");
    expect(alpha()).toMatchObject({ verdict: "issues" });
  });
});

describe("collection tool availability", () => {
  it("deactivates agent_result and agent_cancel with Review's Agent tools off and no Agent extension", async () => {
    harness = await reviewHarness(sdk, { agentToolEnabled: false });
    const current = harness;
    expect(collectionTools(current)).toEqual([]);
    expect(current.pi.getActiveTools()).not.toContain("review_run");

    await reviewSettings(current).apply({
      scope: "project",
      cwd: current.ctx.cwd,
      fieldKey: "agentToolEnabled",
      action: { kind: "set", value: "on" },
    });
    expect(current.pi.getActiveTools()).toContain("review_run");
    expect(collectionTools(current).sort()).toEqual(["agent_cancel", "agent_result"]);

    await reviewSettings(current).apply({
      scope: "project",
      cwd: current.ctx.cwd,
      fieldKey: "agentToolEnabled",
      action: { kind: "set", value: "off" },
    });
    expect(collectionTools(current)).toEqual([]);
  });

  it("keeps the collection tools active for delegation when the Agent extension is loaded", async () => {
    harness = await reviewHarness(
      sdk,
      { agentToolEnabled: false },
      { extensions: [agentExtension] },
    );
    const current = harness;
    expect(collectionTools(current).sort()).toEqual(["agent_cancel", "agent_result"]);
  });
});
