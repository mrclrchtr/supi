import { describe, expect, it } from "vitest";
import {
  createReviewRecoveryDeclineTool,
  createReviewSubmissionTool,
  type ReviewRecoveryTerminalState,
} from "../../src/tool/review_run/child-tools.ts";
import type { ReviewSubmission } from "../../src/types.ts";

describe("submit_review", () => {
  it("remains model-callable but is not exposed to nested codemode scripts", () => {
    const submit = createReviewSubmissionTool({});
    const decline = createReviewRecoveryDeclineTool({});

    expect(submit.exposure).toBe("model-only");
    expect(decline.exposure).toBe("model-only");
  });

  it("preserves an accepted submission when a concurrent evidence check fails later", async () => {
    const submission: { value?: ReviewSubmission } = {};
    let release!: (hasEvidence: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    const terminal: ReviewRecoveryTerminalState = {
      requiresCurrentEvidence: async (id) => (id === "slow" ? pending : true),
    };
    const submit = createReviewSubmissionTool(submission, terminal);
    const args = { findings: [], criteriaCoverage: { status: "complete" as const } };
    const send = (id: string) =>
      submit.execute(id, { ...args, summary: id }, undefined, undefined, {} as never);

    const slow = send("slow");
    await send("accepted");
    release(false);
    expect(await slow).toMatchObject({ isError: true, terminate: true });
    expect(terminal.choice).toBe("submitted");
    expect(submission.value?.summary).toBe("accepted");
  });

  it("validates direct-call arguments before normalization", async () => {
    const submission: { value?: ReviewSubmission } = {};
    const tool = createReviewSubmissionTool(submission);

    await expect(
      tool.execute(
        "call",
        {
          summary: "Invalid.",
          findings: [
            {
              title: "Finding",
              description: "Evidence.",
              blocksAcceptance: true,
              impact: "critical",
              effort: "small",
              confidence: 1,
            },
          ],
          criteriaCoverage: { status: "complete" },
        } as never,
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow("Invalid review submission");
    expect(submission.value).toBeUndefined();
  });
});

describe("decline_review_recovery", () => {
  it("rejects conflicting recovery terminal choices", async () => {
    const submission: { value?: ReviewSubmission } = {};
    const terminal: ReviewRecoveryTerminalState = {};
    const submit = createReviewSubmissionTool(submission, terminal);
    const decline = createReviewRecoveryDeclineTool(terminal);
    const args = {
      summary: "Done.",
      findings: [],
      criteriaCoverage: { status: "complete" as const },
    };

    await submit.execute("submit", args, undefined, undefined, {} as never);
    await expect(
      decline.execute("decline", { reason: "cannot recover" }, undefined, undefined, {} as never),
    ).rejects.toThrow("already has a terminal choice");
    expect(terminal.choice).toBe("conflict");
  });

  it("keeps the terminal conflict when submitting after a decline", async () => {
    const submission: { value?: ReviewSubmission } = {};
    const terminal: ReviewRecoveryTerminalState = {};
    const submit = createReviewSubmissionTool(submission, terminal);
    const decline = createReviewRecoveryDeclineTool(terminal);

    await decline.execute(
      "decline",
      { reason: "cannot recover" },
      undefined,
      undefined,
      {} as never,
    );
    await expect(
      submit.execute(
        "submit",
        { summary: "Done.", findings: [], criteriaCoverage: { status: "complete" } },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow("already has a terminal choice");
    expect(terminal.choice).toBe("conflict");
    expect(submission.value).toBeUndefined();
  });

  it("does not reopen terminal evidence rejection under concurrent submissions", async () => {
    const submission: { value?: ReviewSubmission } = {};
    const terminal: ReviewRecoveryTerminalState = {
      evidencePhase: "correction",
      requiresCurrentEvidence: async (callId) => callId === "submit-ok",
    };
    const submit = createReviewSubmissionTool(submission, terminal);
    const args = {
      summary: "Done.",
      findings: [],
      criteriaCoverage: { status: "complete" as const },
    };

    const results = await Promise.allSettled([
      submit.execute("submit-missing", args, undefined, undefined, {} as never),
      submit.execute("submit-ok", args, undefined, undefined, {} as never),
    ]);

    expect(results[0]).toMatchObject({
      status: "fulfilled",
      value: { isError: true, terminate: true, details: { reason: "missing-target-evidence" } },
    });
    expect(results[1]).toMatchObject({
      status: "rejected",
      reason: expect.objectContaining({ message: expect.stringMatching(/terminal choice/) }),
    });
    expect(terminal.choice).toBe("conflict");
    expect(terminal.evidencePhase).toBe("rejected");
    expect(submission.value).toBeUndefined();
  });

  it("requires one non-empty bounded reason", async () => {
    const holder: { reason?: string } = {};
    const tool = createReviewRecoveryDeclineTool(holder);

    await expect(
      tool.execute("call", { reason: "   " }, undefined, undefined, {} as never),
    ).rejects.toThrow("must contain visible text");
    await expect(
      tool.execute("call", { reason: "\u0000" }, undefined, undefined, {} as never),
    ).rejects.toThrow("must contain visible text");
    await expect(
      tool.execute("call", { reason: "x".repeat(2_001) }, undefined, undefined, {} as never),
    ).rejects.toThrow("Invalid recovery decline");
    await expect(
      tool.execute(
        "call",
        { reason: "retained history is insufficient" },
        undefined,
        undefined,
        {} as never,
      ),
    ).resolves.toMatchObject({ terminate: true });
    expect(holder.reason).toBe("retained history is insufficient");
  });
});
