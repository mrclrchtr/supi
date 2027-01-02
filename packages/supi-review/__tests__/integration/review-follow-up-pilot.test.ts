import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readReviewPilotReport } from "../../src/pilot/report.ts";
import { reviewHarness, text } from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";
import { expectStructuredOutput } from "../helpers/review-feedback.ts";
import { containingLine, finding } from "../helpers/review-fixtures.ts";
import { changeTask, createReviewFollowUpHelpers, stateTask } from "../helpers/review-follow-up.ts";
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

const { inspectTarget, resultsOf, startReview, submitSuccess, submitVerification, waitForChild } =
  createReviewFollowUpHelpers(sdk);

const PRIVATE_TRANSCRIPT = "PRIVATE ALPHA TRANSCRIPT: earlier tool output.";
const PREDECESSOR_TITLE = "Predecessor finding title";
const CURRENT_TITLE = "Current regression title";

function reviewExecutionIds(current: BackgroundHarness): string[] {
  return pilotRecords(current.manager.getBranch()).map(
    (record) => `${record.kind}:${record.executionId}`,
  );
}

async function checkCorrections(
  current: BackgroundHarness,
  batchId: unknown,
  title: string,
  sources: [unknown, string][],
) {
  for (const [executionId, source] of sources) {
    const correction = await current.invoke("review_feedback", {
      executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "refuted", relevance: "unknown" },
      ],
    });
    expect(expectStructuredOutput(correction).recorded).toHaveLength(1);
    const repeated = await current.invoke("agent_result", { batchId });
    expect(containingLine(text(repeated), "[alpha#0]", title)).not.toContain("Previously assessed");
    expect(text(repeated)).not.toContain("review_feedback");
    const confirmation = await current.invoke("review_feedback", {
      executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
      ],
    });
    expect(expectStructuredOutput(confirmation).recorded).toHaveLength(1);
    const restored = await current.invoke("agent_result", { batchId });
    expect(containingLine(text(restored), "[alpha#0]", title)).toContain(
      `confirmed / relevant at ${source}`,
    );
    expect(text(restored)).not.toContain("review_feedback");
  }
}

describe("Review Follow-up pilot interaction", () => {
  it("carries an assessed advisory across consecutive bounded amends but still requests feedback on blockers and caller regressions", async () => {
    harness = await reviewHarness(
      sdk,
      { postReviewPolicy: "ask" },
      { persistentParent: true, pilot: {} },
    );
    const current = harness;
    const { cwd } = current.ctx;
    const base = git(cwd, "rev-parse", "HEAD");
    writeFileSync(join(cwd, "invoice.js"), "export const invoice = total => total.toFixed(2);\n");
    git(cwd, "add", "invoice.js");
    git(cwd, "commit", "-am", "B");
    const first = await startReview(
      current,
      { target: { committed: { from: base } }, tasks: [changeTask("alpha")] },
      0,
    );
    const advisory = finding("Document the output units");
    const blocker = finding("Negative totals are accepted", { blocksAcceptance: true });
    const regression = finding("Indirect invoice caller still expects a number", {
      location: { path: "invoice.js", startLine: 1 },
    });
    inspectTarget(first.child);
    await submitSuccess(first.child, "Reviewed totals.", [advisory, blocker]);
    const report = await first.pending;
    const [{ conversationId }] = resultsOf(report);
    const assessed = await current.invoke("review_feedback", {
      executionId: report.details.executionId,
      assessments: [
        { taskId: "alpha", findingPosition: 0, correctness: "confirmed", relevance: "relevant" },
        { taskId: "alpha", findingPosition: 1, correctness: "confirmed", relevance: "relevant" },
      ],
    });
    expect(expectStructuredOutput(assessed).recorded).toHaveLength(2);

    for (const [label, references] of [
      ["C", ["F1", "F2"]],
      ["D", ["F3", "F4", "F5"]],
    ] as const) {
      const totals = label === "C" ? "export const total = null;" : "export const total = '0';";
      writeFileSync(join(cwd, "totals.js"), totals);
      git(cwd, "add", "totals.js");
      git(cwd, "commit", "--amend", "-am", label);
      const { child, pending } = await startReview(
        current,
        { tasks: [{ verify: { conversationId } }] },
        current.children.length,
      );
      inspectTarget(child, "totals.js", totals);
      inspectTarget(child, "invoice.js", "export const invoice = total => total.toFixed(2);");
      await submitVerification(child, {
        findings: [
          advisory,
          blocker,
          label === "C"
            ? regression
            : {
                ...regression,
                description:
                  "The changed dependency now returns a string; invoice still invokes toFixed.",
              },
        ],
        reconciliation: references.map((reference, index) => ({
          reference,
          disposition: "open",
          currentFinding: index + 1,
          unchanged: true,
          explanation: "The correction leaves this finding unchanged.",
        })),
        coverage: {
          status: "complete",
          checked: "Totals and indirect invoice callers",
          excluded: "Unrelated exports",
        },
      });
      child.finish("Checked totals and callers.");
      const verified = await pending;
      expect(containingLine(text(verified), "[alpha#0]", advisory.title)).toContain(
        "Previously assessed",
      );
      expect(containingLine(text(verified), "[alpha#2]", regression.title)).not.toContain(
        "Previously assessed",
      );
      const feedback = await current.invoke("review_feedback", {
        executionId: verified.details.executionId,
        assessments: [],
      });
      expect(expectStructuredOutput(feedback).missing).toEqual([
        { taskId: "alpha", findingPosition: 1 },
        { taskId: "alpha", findingPosition: 2 },
      ]);
      if (label === "C") {
        const response = await current.invoke("review_feedback", {
          executionId: verified.details.executionId,
          assessments: [
            {
              taskId: "alpha",
              findingPosition: 2,
              correctness: "confirmed",
              relevance: "relevant",
            },
          ],
        });
        expect(expectStructuredOutput(response).recorded).toHaveLength(1);
      }
    }

    writeFileSync(join(cwd, "totals.js"), "export const total = 0;");
    git(cwd, "commit", "--amend", "-am", "E");
    const launch = await current.invoke("review_run", {
      mode: "background",
      tasks: [{ verify: { conversationId } }],
    });
    const child = await waitForChild(current, 3);
    inspectTarget(child, "totals.js", "export const total = 0;");
    await submitVerification(child, {
      findings: [advisory],
      reconciliation: [
        {
          reference: "F6",
          disposition: "open",
          unchanged: true,
          currentFinding: 1,
          explanation: "The units are still undocumented.",
        },
        { reference: "F7", disposition: "resolved", explanation: "Negative totals are rejected." },
        { reference: "F8", disposition: "resolved", explanation: "Invoices receive a number." },
      ],
      coverage: { status: "complete", checked: "Totals and invoices", excluded: "Other forms" },
    });
    child.finish("Checked totals and invoices.");
    for (const wait of [true, false]) {
      const delivered = await current.invoke("agent_result", {
        batchId: launch.details.batchId,
        wait,
      });
      expect(text(delivered)).not.toContain("review_feedback");
      expect(text(delivered)).toContain("confirmed / relevant at F1");
      expect(text(delivered)).toContain("ask_user");
    }
    expect(
      readReviewPilotReport({ sessionsDir: join(cwd, "sessions") }).tasks.assessments,
    ).toMatchObject({
      reported: 9,
      confirmed: 3,
      reused: 3,
      missing: 3,
    });
    await checkCorrections(current, launch.details.batchId, advisory.title, [
      [report.details.executionId, "F1"],
      [launch.details.executionId, "F9"],
    ]);
    writeFileSync(
      join(cwd, ".pi", "supi", "config.json"),
      JSON.stringify({ review: { pilotEnabled: false } }),
    );
    const disabled = await current.invoke("agent_result", { batchId: launch.details.batchId });
    expect(containingLine(text(disabled), "[alpha#0]", advisory.title)).not.toContain(
      "Previously assessed",
    );
    expect(text(disabled)).not.toContain("review_feedback");
  });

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
    const firstChild = await waitForChild(current, 0);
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
    expect(text(repeated)).toContain(PREDECESSOR_TITLE);
    expect(repeated.details).toMatchObject({ delivery: [{ taskId: "alpha", status: "repeat" }] });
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
    const followChild = await waitForChild(current, 1);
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
    expect(containingLine(followText, "open", PREDECESSOR_TITLE)).toContain("F1 → F2");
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
    expect(text(repeatedFollow)).toContain(CURRENT_TITLE);
    expect(repeatedFollow.details).toMatchObject({
      delivery: [{ taskId: "alpha", status: "repeat" }],
    });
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
