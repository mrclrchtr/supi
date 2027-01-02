import { symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, expect, it, vi } from "vitest";
import { readSavedReviewConversations } from "../../src/tool/review_run/checkpoint-record.ts";
import { finding, fullReport, reviewHarness, text } from "../helpers/background-review.ts";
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
  vi.clearAllMocks();
});
const {
  inspectTarget,
  resultsOf,
  reviewRunEntries,
  startReview,
  submitSuccess,
  submitVerification,
  verificationBaseline,
  waitForChild,
} = createReviewFollowUpHelpers(sdk);

function expectExplicitCarry(report: Awaited<ReturnType<BackgroundHarness["invoke"]>>) {
  for (const output of [text(report), fullReport(report)]) {
    expect(output).toMatch(/Unverified obligations: 1.*explicitly.*fresh review/i);
    expect(output).not.toContain("carried into the next Review Follow-up");
  }
}

async function reviewed() {
  const current = await reviewHarness(sdk, {}, { persistentParent: true });
  harness = current;
  const { cwd } = current.ctx;
  const { base, report } = await verificationBaseline(current);
  const tip = git(cwd, "rev-parse", "HEAD");
  const tasks = [{ verify: { followUpId: report.details.followUpId } }];
  git(cwd, "switch", "--detach", base);
  function commit(path: string, value: string) {
    writeFileSync(join(cwd, path), `${value}\n`);
    git(cwd, "add", path);
    git(cwd, "commit", "-m", value);
    return git(cwd, "rev-parse", "HEAD");
  }
  return { current, base, tip, tasks, commit, report };
}

it("separates upstream edits from fixes and keeps the original full review across a restart", async () => {
  const { current, base, tip, tasks, commit, report } = await reviewed();
  const from = commit("notes.txt", "upstream only");
  const to = commit("tracked.txt", "corrected");
  const target = { committed: { from, to } };
  const { pending, child } = await startReview(current, { target, tasks }, 1);
  const prompt = child.session.prompt.mock.calls[0]?.[0];
  const replay = JSON.parse(
    prompt
      .split("\n")
      .find((line: string) => line.startsWith("{") && line.includes('"upstream"')) ?? "null",
  );
  expect(replay).toMatchObject({ base, previous: tip, currentBase: from, tip: to });
  expect(replay.upstream).toContain("+upstream only");
  expect(replay.upstream).not.toContain("corrected");
  expect(replay.fixes).toContain("-frozen");
  expect(replay.fixes).toContain("+corrected");
  expect(replay.fixes).not.toContain("upstream only");
  inspectTarget(child, "tracked.txt", "corrected\n");
  await submitVerification(child, {
    findings: [{ ...finding, title: "Check the caller", blocksAcceptance: false }],
  });
  child.finish("Checked the correction.");
  const delivered = await pending;
  expect(resultsOf(delivered)[0]).toMatchObject({
    assessment: "verification",
    outcome: "verified",
  });
  expect(resultsOf(delivered)[0]).not.toHaveProperty("verdict");
  await current.reopenParent();
  const saved = readSavedReviewConversations(reviewRunEntries(current)).conversations[0];
  const original = resultsOf(report)[0]?.checkpoint;
  expect(saved?.latest).toMatchObject({
    assignment: { resolvedTarget: { fromCommit: base, toCommit: tip } },
    round: { target: { fromCommit: from, toCommit: to }, lastFullCheckpointId: expect.any(String) },
  });
  expect(original).toMatchObject({ checkpointId: saved?.latest?.round?.lastFullCheckpointId });
  expect(JSON.stringify(delivered.content)).not.toContain("continue:");
  const conversationId = saved?.conversationId;
  await expect(
    current.invoke("review_run", { tasks: [{ continue: { conversationId } }] }),
  ).rejects.toThrow(/fresh review/i);
  commit("tracked.txt", "follow-on");
  const follow = await startReview(
    current,
    { tasks: [{ verify: { conversationId } }] },
    current.children.length,
  );
  expect(follow.child.session.prompt.mock.calls[0]?.[0]).toContain(`git diff --cached ${to} --`);
  inspectTarget(follow.child, "tracked.txt", "follow-on\n");
  await submitVerification(follow.child, {
    reconciliation: [{ reference: "F2", disposition: "unverified", explanation: "Missing caller" }],
  });
  follow.child.finish("Checked follow-on.");
  const later = await follow.pending;
  expect(later.details.workspaceReceipt).toMatchObject({ fromCommit: from });
  expect(resultsOf(later)[0]).toMatchObject({ outcome: "incomplete" });
  expect(text(later)).toContain("verify:");
  expect(text(later)).toMatch(/fix check inherits/i);
  expectExplicitCarry(later);
});

it("reports the combined replay limit without counting unchanged images or consuming the review", async () => {
  const current = await reviewHarness(sdk);
  harness = current;
  const { cwd } = current.ctx;
  writeFileSync(join(cwd, "calendar.png"), Buffer.from([137, 80, 78, 71, 0, 1]));
  git(cwd, "add", "calendar.png");
  const { base, report } = await verificationBaseline(current);
  const tip = git(cwd, "rev-parse", "HEAD");
  git(cwd, "switch", "--detach", base);
  writeFileSync(join(cwd, "notes.md"), "ü".repeat(4000));
  git(cwd, "add", "notes.md");
  git(cwd, "commit", "-m", "Add research notes");
  const from = git(cwd, "rev-parse", "HEAD");
  git(cwd, "cherry-pick", tip);
  function amend(value: string) {
    writeFileSync(join(cwd, "tracked.txt"), value);
    git(cwd, "commit", "--amend", "-am", "Correct the value");
    const to = git(cwd, "rev-parse", "HEAD");
    return {
      target: { committed: { from, to } },
      tasks: [{ verify: { followUpId: report.details.followUpId } }],
    };
  }
  await expect(current.invoke("review_run", amend("ü".repeat(4000)))).rejects.toThrow(
    /verification unavailable.*upstream 8\d{3} bytes.*corrections 8\d{3} bytes.*16000 bytes/i,
  );
  expect(current.children).toHaveLength(1);
  const { pending, child } = await startReview(current, amend("corrected\n"), 1);
  inspectTarget(child, "tracked.txt", "corrected\n");
  await submitVerification(child, {});
  child.finish();
  expect(resultsOf(await pending)[0]).toMatchObject({ outcome: "verified" });
});

it("stops before dispatch on an empty replay, a conflict, changed instructions or missing batch evidence", async () => {
  const { current, base, tasks, commit, report } = await reviewed();
  const { cwd } = current.ctx;
  const check = (from: string, to: string, selectors: unknown[] = tasks) =>
    current.invoke("review_run", {
      mode: "foreground",
      target: { committed: { from, to } },
      tasks: selectors,
    });
  const from = commit("notes.txt", "new diagnostics");
  const unchanged = commit("tracked.txt", "frozen");
  await expect(check(from, unchanged)).rejects.toThrow(/verification unavailable.*no corrections/i);
  git(cwd, "switch", "--detach", from);
  const to = commit("tracked.txt", "corrected");
  const conversationId = resultsOf(report)[0]?.conversationId;
  await expect(check(from, to, [{ verify: { conversationId } }])).rejects.toThrow(
    /different base/i,
  );
  await expect(check(from, to, [{ verify: { followUpId: "fixcheck-missing" } }])).rejects.toThrow(
    /unknown/i,
  );
  await expect(check(from, "HEAD")).rejects.toThrow(/different base/i);
  git(cwd, "switch", "--detach", base);
  const changedRules = commit("CLAUDE.md", "Keep original values.");
  await expect(check(changedRules, commit("tracked.txt", "corrected"))).rejects.toThrow(
    /criteria changed/i,
  );
  git(cwd, "switch", "--detach", base);
  const conflict = commit("tracked.txt", "upstream rewrite");
  await expect(check(conflict, commit("tracked.txt", "resolution"))).rejects.toThrow(/conflict/i);
  const graft = join(cwd, ".git/info/grafts");
  writeFileSync(graft, `${to} ${base}\n`);
  await expect(check(from, to)).rejects.toThrow(/graft/i);
  writeFileSync(graft, "");
  git(cwd, "config", "merge.local.driver", "true");
  await expect(check(conflict, git(cwd, "rev-parse", "HEAD"))).rejects.toThrow(/merge driver/i);
  expect(current.children).toHaveLength(1);
});

it.each(["incomplete", "escalation", "interruption"])(
  "preserves the batch boundary across a replay (%s)",
  async (scenario) => {
    const current = await reviewHarness(sdk);
    harness = current;
    const { cwd } = current.ctx;
    const put = (file: string, value: string) => writeFileSync(join(cwd, file), `${value}\n`);
    put("math.js", "export const amount = cents => cents;");
    git(cwd, "add", "math.js");
    git(cwd, "commit", "-m", "Base");
    const base = git(cwd, "rev-parse", "HEAD");
    const order = (name: string) =>
      `import {amount} from './math.js'; export const order = n => ({cents:amount(n),name:'${name}'});`;
    put("order.js", order("wrong"));
    git(cwd, "add", "order.js");
    git(cwd, "commit", "-am", "Order");
    const run = (from: string, tasks: unknown[], mode = "foreground") =>
      current.invoke("review_run", {
        mode,
        target: { committed: { from, to: git(cwd, "rev-parse", "HEAD") } },
        tasks,
      });
    const first = run(base, [changeTask("spec"), changeTask("states")]);
    await waitForChild(current, 1, first);
    const missing = { status: "incomplete", reason: "Missing display contract" };
    for (const id of ["spec", "states"]) {
      const child = current.child(id);
      inspectTarget(child, "order.js", order("wrong"));
      await submitSuccess(
        child,
        id,
        [{ ...finding, title: `${id} name` }],
        undefined,
        scenario === "incomplete" && id === "states" ? missing : undefined,
      );
    }
    const tasks = [{ verify: { followUpId: (await first).details.followUpId } }];
    git(cwd, "switch", "--detach", base);
    put("math.js", "export const amount = cents => cents / 100;");
    git(cwd, "commit", "-am", "Change units");
    const from = git(cwd, "rev-parse", "HEAD");
    put("order.js", order("fixed"));
    git(cwd, "add", "order.js");
    git(cwd, "commit", "-m", "Fix name");
    const next = run(from, tasks, scenario === "escalation" ? "background" : "foreground");
    if (scenario === "incomplete") {
      await expect(next).rejects.toThrow(/verification unavailable.*complete criteria coverage/i);
      expect(current.children).toHaveLength(2);
      return;
    }
    if (scenario === "interruption") {
      const interrupted = await waitForChild(current, 3, next);
      const peer = current.children[2];
      inspectTarget(peer, "order.js", order("fixed"));
      await submitVerification(peer, {});
      peer.finish();
      inspectTarget(interrupted, "order.js", order("fixed"));
      interrupted.failProvider("503 Service Unavailable");
      await vi.waitFor(() => expect(interrupted.session.prompt).toHaveBeenCalledTimes(2));
      interrupted.failProvider("503 Service Unavailable");
      const results = resultsOf(await next);
      expect(results).toContainEqual(expect.objectContaining({ outcome: "verified" }));
      expect(results).toContainEqual(
        expect.objectContaining({ status: "failed", resumeId: expect.any(String) }),
      );
      await expect(run(from, tasks)).rejects.toThrow(/stale/i);
      return;
    }
    const { batchId } = (await next).details;
    await waitForChild(current, 3);
    for (const child of current.children.slice(2)) {
      const prompt = child.session.prompt.mock.calls[0]?.[0];
      expect(prompt).toContain("cents / 100");
      expect(prompt).toContain("name:'fixed'");
      inspectTarget(child, "order.js", order("fixed"));
      await submitVerification(
        child,
        child === current.children[2]
          ? {
              criteriaCoverage: missing,
              reconciliation: [
                { reference: "F1", disposition: "unverified", explanation: "Missing evidence" },
              ],
            }
          : {
              coverage: {
                status: "unbounded",
                checked: "Units",
                excluded: "Callers",
                reason: "Changed shared dependency",
              },
            },
      );
      child.finish();
      if (child === current.children[2]) {
        await vi.waitFor(() => expect(child.runtime.dispose).toHaveBeenCalled());
        const early = await current.invoke("agent_result", { batchId });
        expect(early.details.complete).toBe(false);
        expectExplicitCarry(early);
        expect(text(early)).not.toMatch(/fix check inherits/i);
      }
    }
    const delivered = await current.invoke("agent_result", { batchId, wait: true });
    for (const result of resultsOf(delivered)) {
      expect(result).toMatchObject({ outcome: "full_review_required" });
      await expect(
        run(from, [{ verify: { conversationId: result.conversationId } }]),
      ).rejects.toThrow(/full review is required/i);
    }
    expectExplicitCarry(delivered);
    await expect(run(from, tasks)).rejects.toThrow(/stale/i);
  },
);

it("locates a binary correction after a file changes type", async () => {
  const { current, tasks, commit } = await reviewed();
  const { cwd } = current.ctx;
  const from = commit("notes.txt", "upstream");
  unlinkSync(join(cwd, "tracked.txt"));
  symlinkSync("notes.txt", join(cwd, "tracked.txt"));
  writeFileSync(join(cwd, "z.png"), Buffer.from([137, 80, 78, 71, 0, 1]));
  git(cwd, "add", "tracked.txt", "z.png");
  git(cwd, "commit", "-m", "Change file type and add image");
  const to = git(cwd, "rev-parse", "HEAD");
  const pending = current.invoke("review_run", { target: { committed: { from, to } }, tasks });
  await expect(pending).rejects.toThrow(/corrections.*z\.png.*binary/i);
  expect(current.children).toHaveLength(1);
});

it("rejects upstream gitlink summaries even with diff.submodule=log", async () => {
  const { current, base, tasks, commit } = await reviewed();
  const { cwd } = current.ctx;
  git(cwd, "config", "diff.submodule", "log");
  git(cwd, "update-index", "--add", "--cacheinfo", `160000,${base},lib`);
  git(cwd, "commit", "-m", "Add submodule");
  const from = git(cwd, "rev-parse", "HEAD");
  const to = commit("tracked.txt", "corrected");
  const pending = current.invoke("review_run", {
    mode: "foreground",
    target: { committed: { from, to } },
    tasks,
  });
  await expect(waitForChild(current, 1, pending)).rejects.toThrow(/upstream.*lib.*submodule/i);
  expect(current.children).toHaveLength(1);
});
