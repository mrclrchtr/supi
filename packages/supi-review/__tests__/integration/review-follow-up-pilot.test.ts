import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import { reviewHarness, text } from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";
import { expectStructuredOutput } from "../helpers/review-feedback.ts";
import { containingLine, finding } from "../helpers/review-fixtures.ts";
import { createReviewFollowUpHelpers, stateTask } from "../helpers/review-follow-up.ts";
import { flushTasks, pilotRecords } from "../helpers/review-pilot.ts";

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

const { inspectTarget, resultsOf, submitSuccess } = createReviewFollowUpHelpers(sdk);

const PRIVATE_TRANSCRIPT = "PRIVATE ALPHA TRANSCRIPT: earlier tool output.";
const PREDECESSOR_TITLE = "Predecessor finding title";
const CURRENT_TITLE = "Current regression title";

function reviewExecutionIds(current: BackgroundHarness): string[] {
  return pilotRecords(current.manager.getBranch()).map(
    (record) => `${record.kind}:${record.executionId}`,
  );
}

describe("Review Follow-up pilot interaction", () => {
  it("keeps pilot records private and distinct from reconciliation references across collection", async () => {
    let clock = 10_000;
    harness = await reviewHarness(sdk, {}, { persistentParent: true, pilot: { now: () => clock } });
    const current = harness;
    const cwd = current.ctx.cwd;
    expect(current.pi.getActiveTools()).toContain("review_feedback");

    const firstStart = await current.invoke("review_run", {
      mode: "background",
      target: {},
      tasks: [stateTask("alpha")],
    });
    const firstDetails = firstStart.details as { batchId: string; executionId?: string };
    const firstExecutionId = firstDetails.executionId;
    if (typeof firstExecutionId !== "string") throw new Error("Missing first Review identity.");
    await vi.waitFor(() => expect(current.children).toHaveLength(1));
    const firstChild = current.children[0];
    if (!firstChild) throw new Error("Missing first Reviewer child.");
    await vi.waitFor(() => expect(firstChild.session.isStreaming).toBe(true));
    inspectTarget(firstChild, "tracked.txt", `${PRIVATE_TRANSCRIPT}\n`);
    clock = 15_000;
    await submitSuccess(firstChild, "First review summary.", [
      finding(PREDECESSOR_TITLE, { blocksAcceptance: true, impact: "high", confidence: 0.9 }),
    ]);
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(1));
    await vi.waitFor(() =>
      expect(
        pilotRecords(current.manager.getBranch()).some(
          (record) =>
            record.kind === "review-completion" && record.executionId === firstExecutionId,
        ),
      ).toBe(true),
    );
    await flushTasks();

    const collected = await current.invoke("agent_result", { batchId: firstDetails.batchId });
    const firstResult = resultsOf(collected)[0];
    const conversationId = firstResult?.conversationId as string | undefined;
    if (!conversationId) throw new Error("Missing saved Review conversation.");
    expect(JSON.stringify(firstResult?.checkpoint)).toContain(PRIVATE_TRANSCRIPT);
    const firstReport = text(collected);
    const firstFindingLine = containingLine(firstReport, "[alpha#0]", "[F1]", PREDECESSOR_TITLE);
    expect(firstFindingLine).toContain("blocking");
    expect(firstFindingLine).not.toContain("[F2]");
    const afterCollection = pilotRecords(current.manager.getBranch());
    expect(afterCollection.map((record) => record.kind)).toEqual([
      "review-start",
      "review-completion",
    ]);
    expect(JSON.stringify(afterCollection)).not.toContain(PRIVATE_TRANSCRIPT);
    expect(JSON.stringify(afterCollection)).not.toContain(PREDECESSOR_TITLE);
    expect(readReviewPilotReport({ sessionsDir: join(cwd, "sessions") }).reviews).toMatchObject({
      starts: 1,
      completions: 1,
      missingCompletions: 0,
    });

    const repeated = await current.invoke("agent_result", { batchId: firstDetails.batchId });
    expect(text(repeated)).toBe(firstReport);
    expect(JSON.stringify(pilotRecords(current.manager.getBranch()))).toBe(
      JSON.stringify(afterCollection),
    );
    expect(readReviewPilotReport({ sessionsDir: join(cwd, "sessions") }).reviews).toMatchObject({
      starts: 1,
      completions: 1,
      missingCompletions: 0,
    });

    writeFileSync(join(cwd, "tracked.txt"), "revised\n");
    git(cwd, "add", "tracked.txt");
    git(cwd, "commit", "-m", "revised");
    clock = 30_000;
    const followStart = await current.invoke("review_run", {
      mode: "background",
      target: {},
      tasks: [{ continue: { conversationId } }],
    });
    const followDetails = followStart.details as { batchId: string; executionId?: string };
    const followExecutionId = followDetails.executionId;
    if (typeof followExecutionId !== "string")
      throw new Error("Missing follow-up Review identity.");
    await vi.waitFor(() => expect(current.children).toHaveLength(2));
    const followChild = current.children[1];
    if (!followChild) throw new Error("Missing follow-up Reviewer child.");
    await vi.waitFor(() => expect(followChild.session.isStreaming).toBe(true));
    expect(JSON.stringify(followChild.session.sessionManager.getEntries())).toContain(
      PRIVATE_TRANSCRIPT,
    );
    inspectTarget(followChild, "tracked.txt", "revised\n");
    clock = 40_000;
    await submitSuccess(
      followChild,
      "Follow-up review summary.",
      [finding(CURRENT_TITLE, { blocksAcceptance: true, impact: "high", confidence: 0.9 })],
      [
        {
          reference: "F1",
          disposition: "open",
          currentFinding: 1,
          explanation: "Still present in the revised state.",
        },
      ],
    );
    await vi.waitFor(() => expect(reviewWorktrees(cwd)).toHaveLength(0));
    await vi.waitFor(() => expect(current.pi.messages).toHaveLength(2));
    await vi.waitFor(() =>
      expect(
        pilotRecords(current.manager.getBranch()).some(
          (record) =>
            record.kind === "review-completion" && record.executionId === followExecutionId,
        ),
      ).toBe(true),
    );
    await flushTasks();

    const followCollected = await current.invoke("agent_result", {
      batchId: followDetails.batchId,
    });
    const followText = text(followCollected);
    expect(followText).toContain(`Review ID: ${followExecutionId}`);
    const followFindingLine = containingLine(followText, "[alpha#0]", "[F2]", CURRENT_TITLE);
    expect(followFindingLine).toContain("blocking");
    expect(followFindingLine).not.toContain("[F1]");
    expect(followText).toContain("Predecessor reconciliation:");
    expect(containingLine(followText, "F1", "open", PREDECESSOR_TITLE)).toContain(
      "current finding 1 [F2]",
    );
    expect(followText).not.toContain(PRIVATE_TRANSCRIPT);
    const followResult = resultsOf(followCollected)[0];
    expect(followResult?.checkpoint).toMatchObject({ parentCheckpointId: expect.any(String) });

    const followRecords = pilotRecords(current.manager.getBranch());
    expect(followRecords.map((record) => `${record.kind}:${record.executionId}`)).toEqual([
      `review-start:${firstExecutionId}`,
      `review-completion:${firstExecutionId}`,
      `review-start:${followExecutionId}`,
      `review-completion:${followExecutionId}`,
    ]);
    const followCompletion = followRecords.find(
      (record) => record.kind === "review-completion" && record.executionId === followExecutionId,
    );
    if (followCompletion?.kind !== "review-completion") {
      throw new Error("Missing follow-up pilot completion.");
    }
    expect(followCompletion).toMatchObject({
      delivery: "background",
      status: "completed",
      tasks: [
        {
          taskId: "alpha",
          status: "completed",
          verdict: "issues",
          findingCounts: { total: 1, blocking: 1 },
          findings: [{ position: 0, blocksAcceptance: true, impact: "high" }],
        },
      ],
    });
    expect(followCompletion.tasks[0]?.findings).toHaveLength(1);
    const pilotJson = JSON.stringify(followRecords);
    expect(pilotJson).not.toContain(PRIVATE_TRANSCRIPT);
    expect(pilotJson).not.toContain(PREDECESSOR_TITLE);
    expect(pilotJson).not.toContain(CURRENT_TITLE);

    const repeatedFollow = await current.invoke("agent_result", {
      batchId: followDetails.batchId,
    });
    expect(text(repeatedFollow)).toBe(followText);
    expect(pilotRecords(current.manager.getBranch())).toHaveLength(followRecords.length);
    expect(readReviewPilotReport({ sessionsDir: join(cwd, "sessions") }).reviews).toMatchObject({
      starts: 2,
      completions: 2,
      missingCompletions: 0,
    });

    const feedback = await current.invoke("review_feedback", {
      executionId: followExecutionId,
      assessments: [
        {
          taskId: "alpha",
          findingPosition: 0,
          correctness: "confirmed",
          relevance: "relevant",
        },
        {
          taskId: "F1",
          findingPosition: 0,
          correctness: "confirmed",
          relevance: "relevant",
        },
      ],
    });
    const output = expectStructuredOutput(feedback);
    expect(output.outcome).toBe("invalid");
    expect(output.recorded).toEqual([
      expect.objectContaining({
        taskId: "alpha",
        findingPosition: 0,
        correctness: "confirmed",
        relevance: "relevant",
      }),
    ]);
    expect(output.rejected).toEqual([
      expect.objectContaining({
        taskId: "F1",
        findingPosition: 0,
        field: "finding",
        reason: "unknown",
      }),
    ]);
    expect(output.missing).toEqual([]);
    expect(reviewExecutionIds(current)).toEqual([
      `review-start:${firstExecutionId}`,
      `review-completion:${firstExecutionId}`,
      `review-start:${followExecutionId}`,
      `review-completion:${followExecutionId}`,
    ]);
  });
});
