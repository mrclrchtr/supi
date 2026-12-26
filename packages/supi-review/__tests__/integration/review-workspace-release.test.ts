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
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { repositoryTemplate } from "@mrclrchtr/supi-test-utils/git";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reviewHarness, task } from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";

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

import { executePreparedReview, prepareReview } from "../../src/tool/review_run/workflow.ts";
import type { ReviewModelSelection, ReviewTask } from "../../src/types.ts";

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

/** The left-over workspace named by a warning; its recovery command must remove it. */
function expectRecoverable(message: string, cwd: string) {
  const [, command, workspace] =
    /Review Workspace cleanup warning: .* Recovery: (git worktree remove --force '([^']+)'.*)$/s.exec(
      message,
    ) ?? [];
  if (!command || !workspace) throw new Error(`Missing recovery command in: ${message}`);
  unreleased.push(workspace);
  expect(existsSync(workspace)).toBe(true);
  chmodSync(join(workspace, "blocked"), 0o755);
  execFileSync("sh", ["-c", command], { cwd, stdio: "pipe" });
  expect(existsSync(dirname(workspace))).toBe(false);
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
    reviewerModel: model,
    ...options,
  });

async function invalidReason(options?: Parameters<typeof prepare>[0]): Promise<string> {
  const outcome = await prepare(options);
  if (outcome.kind !== "invalid") throw new Error(`Expected invalid, got ${outcome.kind}.`);
  return outcome.reason;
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
    const message = await invalidReason(options);
    expect(message).toMatch(reason);
    expectRecoverable(message, repo);
  });

  it("reports the recovery command when the Dependency Bootstrap fails", async () => {
    const message = await invalidReason({ bootstrapCommand: `${BLOCK} && exit 1` });
    expect(message).toMatch(/^Configured Dependency Bootstrap failed\./);
    expectRecoverable(message, repo);
  });

  it("reports the recovery command when freezing itself fails", async () => {
    installCheckoutHook(BLOCK);
    const message = await invalidReason();
    expect(message).toMatch(/^Review Workspace does not match the pinned target patch\./);
    expectRecoverable(message, repo);
  });

  it("reports the recovery command when the target diff cannot be saved", async () => {
    writeFileSync(join(repo, ".git", "info", "exclude"), "blocked/\n");
    const from = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo, "added.txt"), "added\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "change");
    installCheckoutHook(`${BLOCK} && mkdir ../target.diff`);
    const message = await invalidReason({
      target: { committed: { from, to: "HEAD" } },
      review: { tasks: [{ ...stateTask, mode: "change" }] },
    });
    expect(message).toMatch(/^Could not create the Review Workspace\./);
    expectRecoverable(message, repo);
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
    expectRecoverable(error.message, repo);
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
    expectRecoverable(error.message, repo);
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
    expectRecoverable(error.message, current.ctx.cwd);
  });

  it("fails a collection without wait when a Background Review broke off", async () => {
    harness = await reviewHarness(sdk, { bootstrapCommand: BLOCK });
    const current = harness;
    packet.onBuild = () => {
      throw new Error("Packet failed.");
    };
    const started = await current.invoke("review_run", {
      mode: "background",
      tasks: [task("alpha")],
    });
    const { batchId } = started.details as { batchId: string };
    await vi.waitFor(() => expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0), {
      timeout: 5_000,
    });
    const error = await vi.waitFor(() => rejection(current.invoke("agent_result", { batchId })));
    expect(error.message).toMatch(/^Packet failed\./);
    expectRecoverable(error.message, current.ctx.cwd);
  });
});
