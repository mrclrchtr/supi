import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, expect, it, vi } from "vitest";
import { readSavedReviewConversations } from "../../src/tool/review_run/checkpoint-record.ts";
import { reviewHarness } from "../helpers/background-review.ts";
import { git } from "../helpers/git.ts";
import { createReviewFollowUpHelpers } from "../helpers/review-follow-up.ts";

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
  submitVerification,
  verificationBaseline,
} = createReviewFollowUpHelpers(sdk);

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
  for (const fact of [base, tip, from, to, "+upstream only", "-frozen", "+corrected"]) {
    expect(prompt).toContain(fact);
  }
  inspectTarget(child, "tracked.txt", "corrected\n");
  await submitVerification(child, {});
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
  await submitVerification(follow.child, { reconciliation: [] });
  follow.child.finish("Checked follow-on.");
  expect((await follow.pending).details.workspaceReceipt).toMatchObject({ fromCommit: from });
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
  await expect(check(from, unchanged)).rejects.toThrow(/no corrections/i);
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
  git(cwd, "config", "merge.local.driver", "true");
  await expect(check(conflict, git(cwd, "rev-parse", "HEAD"))).rejects.toThrow(/merge driver/i);
  expect(current.children).toHaveLength(1);
});
