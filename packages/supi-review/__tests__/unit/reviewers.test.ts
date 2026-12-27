import type { AgentRunProviderAuthority } from "@mrclrchtr/supi-agent-runtime/api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewerAssignment } from "../../src/tool/review_run/reviewers.ts";
import { runReviewer } from "../../src/tool/review_run/runner.ts";
import type { ReviewModelSelection } from "../../src/types.ts";
import { stateReview } from "../helpers/review-fixtures.ts";
import { testReviewers } from "../helpers/reviewers.ts";

vi.mock("../../src/tool/review_run/runner.ts", () => ({ runReviewer: vi.fn() }));

const model = { canonicalId: "provider/reviewer", model: {} } as ReviewModelSelection;
function assignment(id: string): ReviewerAssignment {
  return {
    cwd: "/frozen",
    task: { id, mode: "state", instructions: "Review the state." },
    prompt: "Review packet",
    packetHash: "c".repeat(64),
    snapshot: { ...stateReview.snapshot, repositoryRoot: "/source" },
    workspaceReceipt: stateReview.workspaceReceipt,
  };
}

function authority(
  getAvailableAuxiliaryModels: NonNullable<
    AgentRunProviderAuthority["getAvailableAuxiliaryModels"]
  >,
): AgentRunProviderAuthority {
  return {
    getProvider: vi.fn(),
    getProviderAuth: vi.fn(),
    getAvailableAuxiliaryModels,
    classify: vi.fn(),
    generateImages: vi.fn(),
  };
}

describe("configured Reviewers", () => {
  beforeEach(() => {
    vi.mocked(runReviewer).mockClear();
  });

  it("passes the configured recovery model ID without loading auxiliary models by default", async () => {
    const getAvailableAuxiliaryModels = vi.fn();
    const reviewers = testReviewers(model, "max", {
      providerAuthority: authority(getAvailableAuxiliaryModels),
      recoveryModelId: "other/recovery",
    });
    const run = await reviewers.open();
    await run(assignment("state"));
    expect(getAvailableAuxiliaryModels).not.toHaveBeenCalled();
    const invocation = vi.mocked(runReviewer).mock.calls[0][0];
    expect(invocation.recoveryModelId).toBe("other/recovery");
    expect(invocation).not.toHaveProperty("authorizedAuxiliaryModels");
  });

  it("shares one frozen auxiliary catalogue per opened Review with codemode enabled", async () => {
    const catalogue = {
      classifiers: [{ provider: "classifier-provider", id: "reviewer-classifier" }],
      images: [{ provider: "image-provider", id: "reviewer-image" }],
    };
    const getAvailableAuxiliaryModels = vi.fn().mockResolvedValue(catalogue);
    const reviewers = testReviewers(model, "max", {
      providerAuthority: authority(getAvailableAuxiliaryModels),
      reviewerCodemodeEnabled: true,
    });
    const run = await reviewers.open();
    await Promise.all([run(assignment("first")), run(assignment("second"))]);
    expect(getAvailableAuxiliaryModels).toHaveBeenCalledOnce();
    const [[first], [second]] = vi.mocked(runReviewer).mock.calls;
    expect(first.authorizedAuxiliaryModels).toMatchObject(catalogue);
    expect(Object.isFrozen(first.authorizedAuxiliaryModels)).toBe(true);
    expect(second.authorizedAuxiliaryModels).toBe(first.authorizedAuxiliaryModels);

    const next = await reviewers.open();
    await next(assignment("next"));
    expect(getAvailableAuxiliaryModels).toHaveBeenCalledTimes(2);
    expect(vi.mocked(runReviewer).mock.calls[2][0].authorizedAuxiliaryModels).not.toBe(
      first.authorizedAuxiliaryModels,
    );
  });

  it("rejects immediately on cancellation while the auxiliary catalogue is still pending", async () => {
    const getAvailableAuxiliaryModels = vi.fn(() => new Promise<never>(() => {}));
    const reviewers = testReviewers(model, "max", {
      providerAuthority: authority(getAvailableAuxiliaryModels),
      reviewerCodemodeEnabled: true,
    });
    const controller = new AbortController();
    const opening = reviewers.open(controller.signal);
    await vi.waitFor(() => expect(getAvailableAuxiliaryModels).toHaveBeenCalledOnce());
    const reason = new Error("Review invocation canceled.");
    controller.abort(reason);
    await expect(opening).rejects.toBe(reason);
  });
});
