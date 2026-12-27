import { describe, expect, it, vi } from "vitest";
import { fakeReviewers } from "../helpers/fake-reviewers.ts";

const mocks = vi.hoisted(() => ({
  materialize: vi.fn(),
  release: vi.fn(),
  resolveReviewSnapshot: vi.fn(),
}));
vi.mock("../../src/git.ts", async (original) => ({
  ...(await original()),
  resolveReviewSnapshot: mocks.resolveReviewSnapshot,
}));
vi.mock("../../src/workspace/review-workspace.ts", async (original) => ({
  ...(await original()),
  materializeReviewWorkspace: mocks.materialize,
}));

import { runReview } from "../../src/tool/review_run/workflow.ts";
import type { ReviewModelSelection, ReviewSnapshot } from "../../src/types.ts";

const snapshot: ReviewSnapshot = {
  repositoryRoot: "/source",
  requestedTarget: {},
  target: { fromCommit: "a".repeat(40), toCommit: "a".repeat(40), includeUncommittedChanges: true },
  title: "Filesystem changes",
  changes: [{ status: "M", path: "a.ts", additions: 1, deletions: 0 }],
  diffHash: "b".repeat(64),
  stats: { files: 1, additions: 1, deletions: 0 },
};
const model = { canonicalId: "provider/model", model: {} } as ReviewModelSelection;

describe("runReview Review Workspace boundary", () => {
  it("shares one frozen workspace across concurrent tasks and releases it after child completion", async () => {
    mocks.resolveReviewSnapshot.mockResolvedValue(snapshot);
    mocks.materialize.mockResolvedValue({
      cwd: "/frozen",
      release: mocks.release,
      receipt: {
        status: "verified",
        fromCommit: "a".repeat(40),
        toCommit: "a".repeat(40),
        includeUncommittedChanges: true,
        expectedWorkspaceHead: "a".repeat(40),
        observedWorkspaceHead: "a".repeat(40),
        expectedDiffHash: "b".repeat(64),
        observedDiffHash: "b".repeat(64),
        changedPathCount: 1,
      },
    });
    const reviewers = fakeReviewers(model);

    await runReview({
      cwd: "/source",
      target: {},
      reviewers,
      review: {
        tasks: [
          { id: "standards", instructions: "Check standards.", mode: "change" },
          { id: "spec", instructions: "Check the spec.", mode: "change" },
        ],
      },
    });

    expect(mocks.materialize).toHaveBeenCalledOnce();
    expect(reviewers.runReviewer).toHaveBeenCalledTimes(2);
    for (const [assignment] of reviewers.runReviewer.mock.calls) {
      expect(assignment.cwd).toBe("/frozen");
    }
    expect(mocks.release).toHaveBeenCalledOnce();
  });

  it("sanitizes the workspace startup reason while retaining the original error as cause", async () => {
    mocks.resolveReviewSnapshot.mockResolvedValue(snapshot);
    const startupError = new Error("fatal: could not create worktree /private/secret");
    mocks.materialize.mockRejectedValueOnce(startupError);

    const outcome = await runReview({
      cwd: "/source",
      target: {},
      reviewers: fakeReviewers(model),
      review: {
        tasks: [{ id: "standards", instructions: "Check standards.", mode: "change" }],
      },
    });

    expect(outcome.kind).toBe("invalid");
    if (outcome.kind !== "invalid") return;
    expect(outcome.reason).toBe("Could not create the Review Workspace.");
    expect(outcome.reason).not.toContain(startupError.message);
    expect(outcome.cause).toBe(startupError);
  });
});
