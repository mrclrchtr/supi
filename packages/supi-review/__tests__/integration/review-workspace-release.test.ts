import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { getTools } from "@mrclrchtr/supi-test-utils";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { repositoryTemplate } from "@mrclrchtr/supi-test-utils/git";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  reviewerInputs,
  reviewHarness,
  submitReview,
  task,
  waitForReviewers,
} from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";
import { createReviewFollowUpHelpers } from "../helpers/review-follow-up.ts";
import { testReviewers } from "../helpers/reviewers.ts";
import { expectStructuredContent } from "../helpers/structured-result.ts";

const sdk = vi.hoisted(() => ({ createAgentSession: vi.fn(), createAgentSessionRuntime: vi.fn() }));
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-coding-agent")>()),
  ...sdk,
}));
const packet = vi.hoisted(() => ({ onBuild: undefined as (() => void) | undefined }));
vi.mock("../../src/target/packet.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/target/packet.ts")>();
  return {
    ...original,
    buildReviewPacket: (...args: Parameters<typeof original.buildReviewPacket>) => {
      packet.onBuild?.();
      return original.buildReviewPacket(...args);
    },
  };
});

import * as workflow from "../../src/tool/review_run/workflow.ts";
import { executePreparedReview, prepareReview } from "../../src/tool/review_run/workflow.ts";
import type { ReviewModelSelection, ReviewTask } from "../../src/types.ts";
import type { ReviewWorkspaceCleanupWarning } from "../../src/workspace/review-workspace.ts";

vi.setConfig({ testTimeout: 30_000 });

const copyRepository = repositoryTemplate();
const model = { canonicalId: "provider/reviewer", model: {} } as ReviewModelSelection;
const stateTask: ReviewTask = { id: "state", instructions: "Review the state.", mode: "state" };

/** Shell command that makes `git worktree remove` fail in its working directory. */
const BLOCK = "mkdir blocked && echo pinned > blocked/file.txt && chmod 555 blocked";

let scratch: string;
let repo: string;
let harness: BackgroundHarness | undefined;
const unreleased: string[] = [];

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "supi-review-release-")));
  repo = join(scratch, "repo");
  mkdirSync(repo);
  copyRepository(repo);
});

afterEach(async () => {
  packet.onBuild = undefined;
  await harness?.close();
  harness = undefined;
  for (const workspace of unreleased.splice(0)) {
    const blocked = join(workspace, "blocked");
    if (existsSync(blocked)) chmodSync(blocked, 0o755);
    rmSync(dirname(workspace), { recursive: true, force: true });
  }
  rmSync(scratch, { recursive: true, force: true });
  vi.clearAllMocks();
});

/** Run a reported recovery command after unblocking its workspace; it must finish the removal. */
function expectRecoverable(
  warning: Pick<ReviewWorkspaceCleanupWarning, "workspacePath" | "recoveryCommand"> | undefined,
  cwd: string,
) {
  if (!warning) throw new Error("Missing release warning.");
  const { workspacePath, recoveryCommand } = warning;
  unreleased.push(workspacePath);
  expect(existsSync(workspacePath)).toBe(true);
  chmodSync(join(workspacePath, "blocked"), 0o755);
  execFileSync("sh", ["-c", recoveryCommand], { cwd, stdio: "pipe" });
  expect(existsSync(dirname(workspacePath))).toBe(false);
}

/** The warning a user or agent can read at the end of an error message or launch reason. */
function visibleWarning(message: string) {
  const [, recoveryCommand, workspacePath] =
    /Review Workspace release warning: .* Recovery: (git -C '[^']+' worktree remove --force --force '([^']+)'; rm -rf '[^']+')/s.exec(
      message,
    ) ?? [];
  if (!recoveryCommand || !workspacePath)
    throw new Error(`Missing recovery command in: ${message}`);
  return { recoveryCommand, workspacePath };
}

const rejection = (work: Promise<unknown>): Promise<Error> =>
  work.then(
    () => {
      throw new Error("Expected a rejection.");
    },
    (error: Error) => error,
  );

const prepare = (options: Partial<Parameters<typeof prepareReview>[0]> = {}) =>
  prepareReview({
    cwd: repo,
    target: {},
    review: { tasks: [stateTask] },
    reviewers: testReviewers(model),
    ...options,
  });

async function invalid(options?: Parameters<typeof prepare>[0]) {
  const outcome = await prepare(options);
  if (outcome.kind !== "invalid") throw new Error(`Expected invalid, got ${outcome.kind}.`);
  return outcome;
}

function installCheckoutHook(script: string): void {
  const hooks = join(scratch, "hooks");
  mkdirSync(hooks);
  writeFileSync(join(hooks, "post-checkout"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  git(repo, "config", "core.hooksPath", hooks);
}

async function waitForFile(path: string): Promise<void> {
  await vi.waitFor(() => expect(existsSync(path)).toBe(true), { timeout: 10_000 });
}

describe("Review Workspace Release during preparation", () => {
  it.each([
    {
      step: "Review Scope validation",
      options: { scope: { paths: ["missing.ts"] } },
      reason: /missing\.ts.*does not exist/,
    },
    {
      step: "criteria resolution",
      options: { review: { tasks: [{ ...stateTask, sources: [{ path: "missing.md" }] }] } },
      reason: /Missing review file/,
    },
  ])("reports the recovery command when $step fails", async ({ options, reason }) => {
    writeFileSync(join(repo, ".git", "info", "exclude"), "blocked/\n");
    installCheckoutHook(BLOCK);
    const outcome = await invalid(options);
    expect(outcome.reason).toMatch(reason);
    expectRecoverable(outcome.cleanupWarning, repo);
  });

  it("reports the recovery command when the Dependency Bootstrap fails", async () => {
    const outcome = await invalid({ bootstrapCommand: `${BLOCK} && exit 1` });
    expect(outcome.reason).toBe("Configured Dependency Bootstrap failed.");
    expect(outcome.cause).toMatchObject({
      cause: expect.objectContaining({ message: "Dependency Bootstrap failed." }),
    });
    expectRecoverable(outcome.cleanupWarning, repo);
  });

  it("reports the recovery command when freezing itself fails", async () => {
    installCheckoutHook(BLOCK);
    const outcome = await invalid();
    expect(outcome.reason).toMatch(/^Review Workspace does not match the pinned target patch\./);
    expectRecoverable(outcome.cleanupWarning, repo);
  });

  it("reports the recovery command when the checkout fails after creating files", async () => {
    installCheckoutHook(`${BLOCK}; exit 1`);
    const outcome = await invalid();
    expect(outcome.reason).toBe("Could not create the Review Workspace.");
    expectRecoverable(outcome.cleanupWarning, repo);
  });

  it("keeps a writable checkout when Git refuses to release its registration", async () => {
    installCheckoutHook(
      `git worktree lock "$PWD" && chmod 555 "$(git rev-parse --absolute-git-dir)"; exit 1`,
    );
    const outcome = await invalid();
    const admin = join(repo, ".git/worktrees/workspace");
    chmodSync(admin, 0o755);
    const warning = outcome.cleanupWarning;
    if (!warning) throw new Error("Missing recovery command.");
    unreleased.push(warning.workspacePath);
    expect(existsSync(warning.workspacePath)).toBe(true);
    execFileSync("sh", ["-c", warning.recoveryCommand], { cwd: scratch });
    expect(reviewWorktrees(repo)).toEqual([]);
    expect(existsSync(dirname(warning.workspacePath))).toBe(false);
  });

  it("deregisters a workspace whose checkout failed", async () => {
    installCheckoutHook("exit 1");
    expect(await invalid()).not.toHaveProperty("cleanupWarning");
    expect(reviewWorktrees(repo)).toEqual([]);
  });

  it("reports the recovery command when the target diff cannot be saved", async () => {
    writeFileSync(join(repo, ".git", "info", "exclude"), "blocked/\n");
    const from = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo, "added.txt"), "added\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "change");
    installCheckoutHook(`${BLOCK} && mkdir ../target.diff`);
    const outcome = await invalid({
      target: { committed: { from, to: "HEAD" } },
      review: { tasks: [{ ...stateTask, mode: "change" }] },
    });
    expect(outcome.reason).toMatch(/^Could not create the Review Workspace\./);
    expectRecoverable(outcome.cleanupWarning, repo);
  });

  it("stays a cancellation and still reports the recovery command", async () => {
    const started = join(scratch, "started");
    const controller = new AbortController();
    const pending = rejection(
      prepare({
        bootstrapCommand: `${BLOCK} && touch '${started}' && exec sleep 30`,
        signal: controller.signal,
      }),
    );
    await waitForFile(started);
    controller.abort();
    const error = await pending;
    expect(error.name).toBe("AbortError");
    expect(error.cause).toBe(controller.signal.reason);
    expectRecoverable(visibleWarning(error.message), repo);
  });

  it("rejects with the unchanged cancellation when the release succeeds", async () => {
    const started = join(scratch, "started");
    const controller = new AbortController();
    const pending = rejection(
      prepare({
        bootstrapCommand: `touch '${started}' && exec sleep 30`,
        signal: controller.signal,
      }),
    );
    await waitForFile(started);
    controller.abort();
    expect(await pending).toBe(controller.signal.reason);
    expect(reviewWorktrees(repo)).toEqual([]);
  });
});

describe("Review Workspace Release after preparation", () => {
  it("keeps the execution error and adds the recovery command", async () => {
    const prepared = await prepare({ bootstrapCommand: BLOCK });
    if (prepared.kind !== "prepared") throw new Error(prepared.reason);
    const failure = new Error("Packet failed.");
    packet.onBuild = () => {
      throw failure;
    };
    const error = await rejection(executePreparedReview(prepared.review));
    expect(error.message).toMatch(/^Packet failed\./);
    expect(error.cause).toBe(failure);
    expectRecoverable(visibleWarning(error.message), repo);
  });

  it("shows the recovery command when a foreground review_run fails", async () => {
    harness = await reviewHarness(sdk, { bootstrapCommand: `${BLOCK} && exit 1` });
    const current = harness;
    const error = await rejection(
      current.invoke("review_run", { mode: "foreground", tasks: [task("alpha")] }),
    );
    expect(error.message).toMatch(/^Configured Dependency Bootstrap failed\./);
    expectRecoverable(visibleWarning(error.message), current.ctx.cwd);
  });

  it("reports the recovery command when the session closes before the batch starts", async () => {
    const started = join(scratch, "started");
    const proceed = join(scratch, "proceed");
    harness = await reviewHarness(sdk, {
      bootstrapCommand: `${BLOCK} && touch '${started}' && until [ -f '${proceed}' ]; do sleep 0.05; done`,
    });
    const current = harness;
    const pending = rejection(
      current.invoke("review_run", { mode: "background", tasks: [task("alpha")] }),
    );
    await waitForFile(started);
    await current.pi.emit("session_shutdown", { type: "session_shutdown" }, current.ctx);
    writeFileSync(proceed, "");
    const error = await pending;
    expect(error.message).toMatch(/session is closed/i);
    expectRecoverable(visibleWarning(error.message), current.ctx.cwd);
  });

  it("writes recovery to the terminal when the TUI has stopped", async () => {
    harness = await reviewHarness(sdk, { bootstrapCommand: BLOCK });
    const current = harness;
    await current.invoke("review_run", { mode: "background", tasks: [task("alpha")] });
    await waitForReviewers(current, 1);
    using stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    await current.pi.emit("session_shutdown", { type: "session_shutdown" }, current.ctx);
    const output = stderr.mock.calls.map(([chunk]) => String(chunk)).join("");
    expectRecoverable(visibleWarning(output), current.ctx.cwd);
  });

  it.each([false, true])(
    "reports a finished batch's recovery at shutdown only if undelivered (collected: %s)",
    async (collected) => {
      harness = await reviewHarness(sdk, { bootstrapCommand: BLOCK });
      const current = harness;
      const started = await current.invoke("review_run", {
        mode: "background",
        tasks: [task("alpha")],
      });
      const { batchId } = started.details;
      await waitForReviewers(current, 1);
      await submitReview(sdk, current, "alpha");
      await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1), { timeout: 5_000 });
      if (collected) {
        const result = await current.invoke("agent_result", { batchId });
        expectRecoverable(
          result.details.cleanupWarning as ReviewWorkspaceCleanupWarning,
          current.ctx.cwd,
        );
      }
      using stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
      await current.pi.emit("session_shutdown", { type: "session_shutdown" }, current.ctx);
      const output = stderr.mock.calls.map(([chunk]) => String(chunk)).join("");
      if (collected) expect(output).not.toContain("Recovery:");
      else expectRecoverable(visibleWarning(output), current.ctx.cwd);
    },
  );

  it("notifies RPC about a failed release during shutdown", async () => {
    harness = await reviewHarness(sdk, { bootstrapCommand: BLOCK });
    const current = harness;
    Object.assign(current.ctx, { mode: "rpc" });
    const notify = vi.spyOn(current.ctx.ui, "notify");
    await current.invoke("review_run", { mode: "background", tasks: [task("alpha")] });
    await waitForReviewers(current, 1);
    await current.pi.emit("session_shutdown", { type: "session_shutdown" }, current.ctx);
    const warning = notify.mock.calls.find(([message]) => message.includes("Recovery:"));
    expectRecoverable(visibleWarning(warning?.[0] ?? ""), current.ctx.cwd);
  });

  it.each(["branch change", "parent abort", "normal completion"])(
    "reports a failed release without collection after %s",
    async (scenario) => {
      harness = await reviewHarness(sdk, { bootstrapCommand: BLOCK });
      const current = harness;
      const notify = vi.spyOn(current.ctx.ui, "notify");
      const parent = await current.beginParent();
      await current.invoke("review_run", { mode: "background", tasks: [task("alpha")] });
      await waitForReviewers(current, 1);
      const { inputs } = reviewerInputs(sdk, current, "alpha");
      unreleased.push(inputs.cwd);
      if (scenario === "branch change") {
        current.manager.resetLeaf();
        await current.pi.emit("session_tree", { type: "session_tree" }, current.ctx);
      } else if (scenario === "parent abort") {
        parent.abort();
        await current.endParent(true);
      } else {
        await current.endParent();
        await submitReview(sdk, current, "alpha");
      }
      await vi.waitFor(
        () =>
          expect(notify).toHaveBeenCalledWith(
            expect.stringContaining(
              `Recovery: git -C '${realpathSync(current.ctx.cwd)}' worktree remove --force --force '${inputs.cwd}'`,
            ),
            "warning",
          ),
        { timeout: 5_000 },
      );
    },
  );

  it("announces a Background Review that broke off and fails its collection", async () => {
    harness = await reviewHarness(sdk, { bootstrapCommand: BLOCK });
    const current = harness;
    packet.onBuild = () => {
      throw new Error(`Packet failed. token=synthetic-marker ${"x".repeat(800)}`);
    };
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha")],
    });
    const { batchId } = started.details as { batchId: string };
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1), { timeout: 5_000 });
    const result = await current.invoke("agent_result", { batchId });
    expect(result.isError).toBe(true);
    const tool = getTools(current.pi).find((entry) => entry.name === "agent_result");
    expect(expectStructuredContent(tool, result)).toMatchObject({
      phase: "failed",
      error: expect.stringMatching(/^Packet failed\./),
    });
    expect(JSON.stringify(result)).not.toContain("synthetic-marker");
    expect(result.details.failureReason).toMatch(/^Packet failed\. token=\[REDACTED\]/);
    expect(String(result.details.failureReason).length).toBeLessThanOrEqual(512);
    expect(result.details.cleanupWarning).toMatchObject(
      visibleWarning(String(result.details.error)),
    );
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining("# Review Failed") });
    const repeat = await current.invoke("agent_result", { batchId, wait: true });
    expect(repeat.structuredContent).toMatchObject({
      delivery: [{ taskId: "alpha", status: "repeat" }],
    });
    expectRecoverable(visibleWarning(String(result.details.error)), current.ctx.cwd);
  });

  it("releases a completed follow-up before collection if its batch breaks off", async () => {
    harness = await reviewHarness(sdk);
    const current = harness;
    const initial = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha")],
    });
    await waitForReviewers(current, 1);
    await submitReview(sdk, current, "alpha");
    const saved = await current.invoke("agent_result", {
      batchId: initial.details.batchId,
      wait: true,
    });
    const { resultsOf, inspectTarget, submitSuccess } = createReviewFollowUpHelpers(sdk);
    const conversationId = resultsOf(saved)[0]?.conversationId;
    expect(conversationId).toBeTypeOf("string");
    const request = { mode: "background", tasks: [{ continue: { conversationId } }] };
    const execute = workflow.executePreparedReview;
    const failure = vi
      .spyOn(workflow, "executePreparedReview")
      .mockImplementationOnce(async (...args) => {
        await execute(...args);
        throw new Error("Review failed after task completion.");
      });
    try {
      const started = await current.invoke("review_run", request);
      await waitForReviewers(current, 1);
      const child = current.children[1];
      if (!child) throw new Error("Missing follow-up reviewer");
      inspectTarget(child);
      await submitSuccess(child, "Completed before break-off", [], []);
      await expect(failure.mock.results[0]?.value).rejects.toThrow(/after task completion/);
      await current.invoke("review_run", request);
      const report = await current.invoke("agent_result", {
        batchId: started.details.batchId,
        wait: true,
      });
      expect(report.details).toMatchObject({
        terminalFailure: true,
        results: [{ status: "completed" }],
      });
    } finally {
      failure.mockRestore();
    }
  });

  it("stops running siblings and lets a follow-up retry after a break-off", async () => {
    harness = await reviewHarness(sdk);
    const current = harness;
    await current
      .invoke("review_run", { mode: "background", tasks: [task("alpha")] })
      .then(async (started) => {
        await waitForReviewers(current, 1);
        await submitReview(sdk, current, "alpha");
        const { batchId } = started.details as { batchId: string };
        await current.invoke("agent_result", { batchId, wait: true });
      });
    const collected = current.manager
      .getBranch()
      .flatMap((entry) =>
        entry.type === "message" && entry.message.role === "toolResult"
          ? [entry.message.details as { results?: { conversationId?: string }[] }]
          : [],
      );
    const conversationId = collected.flatMap((details) => details.results ?? [])[0]?.conversationId;
    if (!conversationId) throw new Error("Missing Review conversation.");
    const request = {
      mode: "background",
      tasks: [task("beta"), { continue: { conversationId } }],
    };

    let builds = 0;
    packet.onBuild = () => {
      if (++builds === 2) throw new Error("Packet failed.");
    };
    const { batchId } = (await current.invoke("review_run", request)).details as {
      batchId: string;
    };
    const result = await current.invoke("agent_result", { batchId, wait: true });
    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ terminalFailure: true, error: "Packet failed." });
    expect(current.pi.messages).toHaveLength(0);
    await vi.waitFor(() =>
      expect(current.children.filter((child) => child.session.isStreaming)).toHaveLength(0),
    );

    packet.onBuild = undefined;
    await current.invoke("review_run", request);
    await waitForReviewers(current, 2);
  });
});
