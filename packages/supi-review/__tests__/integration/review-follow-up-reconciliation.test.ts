import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configureDebugRegistry } from "@mrclrchtr/supi-core/debug";
import type { BackgroundHarness } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ReviewHarnessExtras,
  reviewerInputsForChild,
  reviewHarness,
  text,
} from "../helpers/background-review.ts";
import { reviewWorktrees } from "../helpers/git.ts";
import { containingLine, finding } from "../helpers/review-fixtures.ts";
import { createReviewFollowUpHelpers, stateTask } from "../helpers/review-follow-up.ts";

const sdk = vi.hoisted(() => ({ createAgentSession: vi.fn(), createAgentSessionRuntime: vi.fn() }));
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-coding-agent")>()),
  ...sdk,
}));

vi.setConfig({ testTimeout: 30_000 });

let harness: BackgroundHarness | undefined;
let detach: (() => void) | undefined;
afterEach(async () => {
  detach?.();
  detach = undefined;
  await harness?.close();
  harness = undefined;
  configureDebugRegistry({ enabled: false, agentRunRetrospectivesEnabled: false });
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const { inspectTarget, resultsOf, reviewRunEntries, startReview, submit, submitSuccess } =
  createReviewFollowUpHelpers(sdk);

async function startHarness(options: ReviewHarnessExtras = {}): Promise<BackgroundHarness> {
  harness = await reviewHarness(sdk, {}, options);
  return harness;
}

const issue = finding;

async function startFollowUp(
  current: BackgroundHarness,
  conversationId: string,
  childIndex: number,
) {
  return startReview(
    current,
    { target: {}, tasks: [{ continue: { conversationId } }] },
    childIndex,
  );
}

function checkpointFindingReferences(result: Record<string, unknown>): string[] {
  return (result.checkpoint as { result: { findingReferences: string[] } }).result
    .findingReferences;
}

function obligationReferences(result: Record<string, unknown>): string[] {
  return ((result.obligations ?? []) as Array<{ reference: string }>).map(
    (obligation) => obligation.reference,
  );
}

function unverified(references: readonly string[]) {
  return references.map((reference) => ({
    reference,
    disposition: "unverified" as const,
    explanation: "Still cannot verify this obligation.",
  }));
}

async function freshReviewWithFindings(
  current: BackgroundHarness,
  findings: unknown[],
  summary = "FIRST REVIEW",
  childIndex = 0,
) {
  const first = await startReview(current, { target: {}, tasks: [stateTask()] }, childIndex);
  inspectTarget(first.child);
  await submitSuccess(first.child, summary, findings);
  return first.pending;
}

describe("Review Follow-up reconciliation", () => {
  it("reconciles moved findings as open without inflating current finding counts", async () => {
    const current = await startHarness();
    const fresh = await freshReviewWithFindings(current, [
      issue("Missing label", {
        blocksAcceptance: true,
        location: { path: "tracked.txt", startLine: 1, endLine: 1 },
      }),
    ]);
    const first = resultsOf(fresh)[0];
    if (!first) throw new Error("Missing first Review result.");
    expect(first).toMatchObject({ status: "completed", verdict: "issues" });
    const conversationId = first.conversationId as string;
    expect(
      (first.checkpoint as { result: { findingReferences: string[] } }).result.findingReferences,
    ).toEqual(["F1"]);
    const originalEntry = reviewRunEntries(current).at(-1);
    if (originalEntry?.type !== "message" || originalEntry.message.role !== "toolResult") {
      throw new Error("Missing stored fresh Review result.");
    }
    const originalDetails = JSON.stringify(originalEntry.message.details);

    writeFileSync(
      join(current.ctx.cwd, "tracked.txt"),
      "line one\nline two\nexport const marker = 2;\n",
    );
    const second = await startFollowUp(current, conversationId, 1);
    const packet = String(second.child.session.prompt.mock.calls[0]?.[0] ?? "");
    expect(packet).toContain("F1");
    expect(packet).toContain("Missing label");
    expect(packet).toMatch(/predecessor findings/i);
    inspectTarget(second.child, "tracked.txt", "line one\nline two\nexport const marker = 2;\n");
    await submitSuccess(
      second.child,
      "SECOND REVIEW",
      [
        issue("Missing label", {
          blocksAcceptance: true,
          location: { path: "tracked.txt", startLine: 3, endLine: 3 },
        }),
      ],
      [
        {
          reference: "F1",
          disposition: "open",
          explanation: "The label is still missing at the moved lines.",
          currentFinding: 1,
        },
      ],
    );
    const followUp = await second.pending;
    const result = resultsOf(followUp)[0];
    if (!result) throw new Error("Missing follow-up result.");
    expect(result).toMatchObject({
      status: "completed",
      verdict: "issues",
      findingCounts: { total: 1, blocking: 1, nonBlocking: 0 },
      findingReferences: ["F2"],
    });
    const report = text(followUp);
    expect(report).toContain("Findings: 1 total · 1 blocking · 0 non-blocking");
    expect(report).toContain("Predecessor reconciliation:");
    expect(containingLine(report, "[F2]", "Missing label", "blocking")).toBeDefined();
    const openLine = containingLine(report, "F1", "Missing label");
    expect(openLine).toContain("open");
    expect(openLine).toContain("F1 → F2");
    expect(openLine.match(/Missing label/g)).toHaveLength(1);
    expect(report).not.toContain("Findings: 2 total");
    expect(result.findings).toHaveLength(1);
    expect(result.reconciliation).toEqual([
      {
        reference: "F1",
        disposition: "open",
        explanation: "The label is still missing at the moved lines.",
        currentFinding: 1,
        finding: expect.objectContaining({
          title: "Missing label",
          location: { path: "tracked.txt", startLine: 1, endLine: 1 },
        }),
      },
    ]);
    expect(result.obligations).toEqual([]);
    expect(
      (result.checkpoint as { result: { findingReferences: string[] } }).result.findingReferences,
    ).toEqual(["F2"]);
    const originalAfter = reviewRunEntries(current).at(-2);
    const originalAfterDetails =
      originalAfter?.type === "message"
        ? (originalAfter.message as { details?: unknown }).details
        : undefined;
    expect(JSON.stringify(originalAfterDetails)).toBe(originalDetails);
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
  });

  it("rejects missing, unknown, duplicate, and inconsistent reconciliation", async () => {
    const current = await startHarness();
    const fresh = await freshReviewWithFindings(current, [
      issue("First finding"),
      issue("Second finding", { blocksAcceptance: true }),
      issue("Third finding"),
    ]);
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const second = await startFollowUp(current, conversationId, 1);
    inspectTarget(second.child);
    const currentFinding = [issue("Still open")];
    const resolved = {
      reference: "F1",
      disposition: "resolved",
      explanation: "Verified the fix.",
    };
    const open = {
      reference: "F2",
      disposition: "open",
      explanation: "Still present.",
      currentFinding: 1,
    };
    const notApplicable = {
      reference: "F3",
      disposition: "not_applicable",
      explanation: "The flagged code was removed.",
    };

    await expect(submit(second.child, "Missing.", currentFinding)).rejects.toThrow(
      /reconciliation is missing/i,
    );
    await expect(
      submit(second.child, "Unknown.", currentFinding, [
        resolved,
        open,
        notApplicable,
        { reference: "F9", disposition: "resolved", explanation: "Unknown reference." },
      ]),
    ).rejects.toThrow(/unknown predecessor finding/i);
    await expect(
      submit(second.child, "Duplicate.", currentFinding, [resolved, resolved, open, notApplicable]),
    ).rejects.toThrow(/duplicate reference/i);
    await expect(
      submit(second.child, "Incomplete.", currentFinding, [resolved, notApplicable]),
    ).rejects.toThrow(/missing predecessor finding "F2"/i);
    await expect(
      submit(second.child, "No link.", currentFinding, [
        resolved,
        { reference: "F2", disposition: "open", explanation: "No current link." },
        notApplicable,
      ]),
    ).rejects.toThrow(/open disposition.*link/i);
    await expect(
      submit(
        second.child,
        "Bad link.",
        [],
        [resolved, { ...open, currentFinding: 1 }, notApplicable],
      ),
    ).rejects.toThrow(/open disposition.*link/i);
    await expect(
      submit(second.child, "Inconsistent link.", currentFinding, [
        { ...resolved, currentFinding: 1 },
        open,
        notApplicable,
      ]),
    ).rejects.toThrow(/must not link a current finding/i);
    await expect(
      submit(second.child, "Blank explanation.", currentFinding, [
        { ...resolved, explanation: "   " },
        open,
        notApplicable,
      ]),
    ).rejects.toThrow(/Invalid review submission/i);

    await submitSuccess(second.child, "Valid reconciliation.", currentFinding, [
      open,
      resolved,
      notApplicable,
    ]);
    const followUp = await second.pending;
    const result = resultsOf(followUp)[0];
    if (!result) throw new Error("Missing reconciliation result.");
    expect(result).toMatchObject({
      status: "completed",
      verdict: "pass_with_findings",
      findingCounts: { total: 1, nonBlocking: 1 },
    });
    expect(
      (result.reconciliation as Array<{ reference: string }>).map((entry) => entry.reference),
    ).toEqual(["F1", "F2", "F3"]);
    expect(result.obligations).toEqual([]);
    expect(containingLine(text(followUp), "F3", "Third finding")).toContain("not_applicable");
  });

  it("carries unverified obligations across three rounds and does not reopen closed history", async () => {
    const current = await startHarness();
    const fresh = await freshReviewWithFindings(current, [
      issue("First obligation"),
      issue("Second closed"),
    ]);
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;

    const second = await startFollowUp(current, conversationId, 1);
    inspectTarget(second.child);
    await submitSuccess(
      second.child,
      "SECOND REVIEW",
      [],
      [
        {
          reference: "F1",
          disposition: "unverified",
          explanation: "Cannot inspect the generated artifact.",
        },
        {
          reference: "F2",
          disposition: "resolved",
          explanation: "Verified the second fix.",
        },
      ],
    );
    const secondPending = await second.pending;
    const secondResult = resultsOf(secondPending)[0];
    if (!secondResult) throw new Error("Missing second result.");
    expect(secondResult).toMatchObject({
      status: "completed",
      verdict: "incomplete",
      findingCounts: { total: 0, blocking: 0, nonBlocking: 0 },
    });
    const obligationLine = containingLine(text(secondPending), "F1", "First obligation");
    expect(obligationLine).toContain("unverified");
    expect(obligationLine).toContain("carried");
    expect(text(secondPending)).toContain("Cannot inspect the generated artifact.");
    expect(secondResult.findings).toEqual([]);
    expect(secondResult.obligations).toEqual([
      {
        reference: "F1",
        finding: expect.objectContaining({ title: "First obligation" }),
        explanation: "Cannot inspect the generated artifact.",
      },
    ]);
    expect(
      (
        secondResult.checkpoint as {
          result: { findingReferences: string[]; obligations: unknown[] };
        }
      ).result.findingReferences,
    ).toEqual([]);

    const third = await startFollowUp(current, conversationId, 2);
    const packet = String(third.child.session.prompt.mock.calls[0]?.[0] ?? "");
    expect(packet).toContain("F1");
    expect(packet).toContain("First obligation");
    expect(packet).toContain("Cannot inspect the generated artifact.");
    expect(packet).not.toContain("Second closed");
    inspectTarget(third.child);
    await expect(submit(third.child, "Forgot obligation.", [])).rejects.toThrow(
      /missing predecessor finding "F1"/i,
    );
    await submitSuccess(
      third.child,
      "THIRD REVIEW",
      [],
      [
        {
          reference: "F1",
          disposition: "resolved",
          explanation: "Verified the artifact now has the required label.",
        },
      ],
    );
    const thirdResult = resultsOf(await third.pending)[0];
    expect(thirdResult).toMatchObject({
      status: "completed",
      verdict: "pass",
      findingCounts: { total: 0, blocking: 0, nonBlocking: 0 },
    });
    expect(thirdResult?.findings).toEqual([]);
    expect(thirdResult?.obligations).toEqual([]);
    expect(thirdResult?.reconciliation).toEqual([
      {
        reference: "F1",
        disposition: "resolved",
        explanation: "Verified the artifact now has the required label.",
        finding: expect.objectContaining({ title: "First obligation" }),
      },
    ]);
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
  });

  it("reports a new blocker outside the original fix without counting resolved history", async () => {
    const current = await startHarness();
    const fresh = await freshReviewWithFindings(current, [
      issue("Original blocker", { blocksAcceptance: true }),
    ]);
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    writeFileSync(join(current.ctx.cwd, "tracked.txt"), "export const changed = true;\n");
    const second = await startFollowUp(current, conversationId, 1);
    expect(readFileSync(join(current.ctx.cwd, "tracked.txt"), "utf8")).toContain("changed");

    inspectTarget(second.child, "tracked.txt", "export const changed = true;\n");
    await submitSuccess(
      second.child,
      "SECOND REVIEW",
      [
        issue("New regression", {
          blocksAcceptance: true,
          description: "The new export breaks an existing caller.",
          location: { path: "tracked.txt", startLine: 1, endLine: 1 },
        }),
      ],
      [
        {
          reference: "F1",
          disposition: "resolved",
          explanation: "Verified the original blocker is fixed.",
        },
      ],
    );
    const result = resultsOf(await second.pending)[0];
    if (!result) throw new Error("Missing new blocker result.");
    expect(result).toMatchObject({
      status: "completed",
      verdict: "issues",
      findingCounts: { total: 1, blocking: 1, nonBlocking: 0 },
    });
    expect((result.findings as Array<{ title: string }>).map((entry) => entry.title)).toEqual([
      "New regression",
    ]);
    expect(result.reconciliation).toEqual([
      {
        reference: "F1",
        disposition: "resolved",
        explanation: "Verified the original blocker is fixed.",
        finding: expect.objectContaining({ title: "Original blocker" }),
      },
    ]);
    expect(result.obligations).toEqual([]);
  });

  it("rejects a damaged checkpoint record with inconsistent carried obligations", async () => {
    const current = await startHarness();
    const fresh = await freshReviewWithFindings(current, [issue("Carried obligation")]);
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const second = await startFollowUp(current, conversationId, 1);
    inspectTarget(second.child);
    await submitSuccess(
      second.child,
      "SECOND REVIEW",
      [],
      [
        {
          reference: "F1",
          disposition: "unverified",
          explanation: "Evidence gap.",
        },
      ],
    );
    await second.pending;
    const latestEntry = reviewRunEntries(current).at(-1);
    if (latestEntry?.type !== "message" || latestEntry.message.role !== "toolResult") {
      throw new Error("Missing stored follow-up result.");
    }
    const latestTask = (
      latestEntry.message.details as {
        results: Array<{ checkpoint: { result: { obligations: Array<{ reference: string }> } } }>;
      }
    ).results[0];
    if (!latestTask) throw new Error("Missing stored follow-up task.");
    latestTask.checkpoint.result.obligations[0]!.reference = "F9";
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/Saved Review context|Saved Review checkpoint/i);
    expect(current.children).toHaveLength(2);
  });

  it("rejects a damaged stored child reconciliation with changed, missing, or unknown history", async () => {
    const current = await startHarness();
    const fresh = await freshReviewWithFindings(current, [
      issue("Original finding"),
      issue("Closed finding"),
    ]);
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const second = await startFollowUp(current, conversationId, 1);
    inspectTarget(second.child);
    await submitSuccess(
      second.child,
      "SECOND REVIEW",
      [issue("Direct finding")],
      [
        { reference: "F1", disposition: "unverified", explanation: "Still missing evidence." },
        { reference: "F2", disposition: "resolved", explanation: "Verified the closed fix." },
      ],
    );
    await second.pending;
    const third = await startFollowUp(current, conversationId, 2);
    inspectTarget(third.child);
    await submitSuccess(
      third.child,
      "THIRD REVIEW",
      [],
      [
        { reference: "F3", disposition: "resolved", explanation: "Verified the direct finding." },
        { reference: "F1", disposition: "resolved", explanation: "Verified the obligation." },
      ],
    );
    await third.pending;
    const latestEntry = reviewRunEntries(current).at(-1);
    if (latestEntry?.type !== "message" || latestEntry.message.role !== "toolResult") {
      throw new Error("Missing stored follow-up result.");
    }
    const storedTask = (
      latestEntry.message.details as {
        results: Array<{
          reconciliation?: Array<{ reference: string; finding: { title: string } }>;
          checkpoint: {
            result: {
              reconciliation?: Array<{ reference: string; finding: { title: string } }>;
            };
          };
        }>;
      }
    ).results[0];
    if (!storedTask) throw new Error("Missing stored follow-up task.");
    const original = structuredClone(storedTask.checkpoint.result.reconciliation ?? []);
    expect(original.map((entry) => entry.reference)).toEqual(["F3", "F1"]);
    const tamper = (next: typeof original) => {
      storedTask.checkpoint.result.reconciliation = structuredClone(next);
      storedTask.reconciliation = structuredClone(next);
    };
    const expectRejected = async () => {
      await expect(
        current.invoke("review_run", {
          mode: "foreground",
          target: {},
          tasks: [{ continue: { conversationId } }],
        }),
      ).rejects.toThrow(/Saved Review context/i);
      expect(current.children).toHaveLength(3);
    };

    // Changing a predecessor finding snapshot keeps the two stored copies equal but fabricates history.
    tamper([
      { ...original[0]!, finding: { ...original[0]!.finding, title: "Fabricated finding" } },
      original[1]!,
    ]);
    await expectRejected();

    // Dropping a required predecessor entry leaves the stored reconciliation incomplete.
    tamper([original[0]!]);
    await expectRejected();

    // Reopening closed history as F2 is unknown to the direct predecessor.
    tamper([original[0]!, { ...original[1]!, reference: "F2" }]);
    await expectRejected();

    // Restored valid reconciliation continues to the next round.
    tamper(original);
    const fourth = await startFollowUp(current, conversationId, 3);
    inspectTarget(fourth.child);
    await submitSuccess(fourth.child, "FOURTH REVIEW", [], []);
    expect(resultsOf(await fourth.pending)[0]).toMatchObject({
      status: "completed",
      conversationId,
      reconciliation: [],
    });
  });

  it("derives follow-up verdicts from blockers, unverified obligations, and incomplete coverage", async () => {
    const current = await startHarness();
    const coverageFresh = await freshReviewWithFindings(current, [issue("Coverage finding")]);
    const coverageConversation = resultsOf(coverageFresh)[0]?.conversationId as string;
    const coverageFollowUp = await startFollowUp(current, coverageConversation, 1);
    inspectTarget(coverageFollowUp.child);
    await submitSuccess(
      coverageFollowUp.child,
      "Incomplete coverage.",
      [],
      [
        {
          reference: "F1",
          disposition: "resolved",
          explanation: "Verified fixed.",
        },
      ],
      { status: "incomplete", reason: "Spec source unavailable." },
    );
    expect(resultsOf(await coverageFollowUp.pending)[0]).toMatchObject({
      status: "completed",
      verdict: "incomplete",
      findingCounts: { total: 0, blocking: 0, nonBlocking: 0 },
      obligations: [],
    });

    const fresh = await freshReviewWithFindings(current, [issue("Advisory finding")], "FRESH 2", 2);
    const freshResult = resultsOf(fresh)[0];
    if (!freshResult) throw new Error("Missing second fresh result.");
    const conversationId = freshResult.conversationId as string;
    const second = await startFollowUp(current, conversationId, 3);
    inspectTarget(second.child);
    await submitSuccess(
      second.child,
      "Unverified round.",
      [],
      [
        {
          reference: "F1",
          disposition: "unverified",
          explanation: "The test artifact is unavailable.",
        },
      ],
    );
    expect(resultsOf(await second.pending)[0]).toMatchObject({
      status: "completed",
      verdict: "incomplete",
      findingCounts: { total: 0, blocking: 0, nonBlocking: 0 },
    });

    const third = await startFollowUp(current, conversationId, 4);
    inspectTarget(third.child);
    await submitSuccess(
      third.child,
      "Blocking precedence.",
      [issue("New blocker", { blocksAcceptance: true })],
      [
        {
          reference: "F1",
          disposition: "unverified",
          explanation: "The test artifact is still unavailable.",
        },
      ],
      { status: "incomplete", reason: "Spec source unavailable." },
    );
    const thirdResult = resultsOf(await third.pending)[0];
    expect(thirdResult).toMatchObject({
      status: "completed",
      verdict: "issues",
      findingCounts: { total: 1, blocking: 1, nonBlocking: 0 },
    });
    expect(thirdResult?.obligations).toEqual([
      {
        reference: "F1",
        finding: expect.objectContaining({ title: "Advisory finding" }),
        explanation: "The test artifact is still unavailable.",
      },
    ]);
  });

  it("accepts a valid empty predecessor reconciliation and revalidates its checkpoint", async () => {
    const current = await startHarness();
    const fresh = await freshReviewWithFindings(current, [], "CLEAN REVIEW");
    const first = resultsOf(fresh)[0];
    if (!first) throw new Error("Missing clean Review result.");
    expect(first).toMatchObject({ status: "completed", verdict: "pass" });
    const conversationId = first.conversationId as string;

    const second = await startFollowUp(current, conversationId, 1);
    inspectTarget(second.child);
    await submitSuccess(second.child, "EMPTY RECONCILIATION", [], []);
    const secondPending = await second.pending;
    const secondResult = resultsOf(secondPending)[0];
    expect(secondResult).toMatchObject({
      status: "completed",
      verdict: "pass",
      findingCounts: { total: 0, blocking: 0, nonBlocking: 0 },
    });
    expect(secondResult?.reconciliation).toEqual([]);
    expect(secondResult?.obligations).toEqual([]);
    expect(text(secondPending)).not.toContain("Predecessor reconciliation:");

    const third = await startFollowUp(current, conversationId, 2);
    inspectTarget(third.child);
    await submitSuccess(third.child, "THIRD REVIEW");
    const thirdResult = resultsOf(await third.pending)[0];
    expect(thirdResult).toMatchObject({
      status: "completed",
      verdict: "pass",
      findingCounts: { total: 0, blocking: 0, nonBlocking: 0 },
    });
    expect(thirdResult?.reconciliation).toEqual([]);
    expect(thirdResult?.obligations).toEqual([]);
  });

  it("keeps finding references monotonic across an empty predecessor round", async () => {
    const current = await startHarness();
    const fresh = await freshReviewWithFindings(current, [issue("Original issue")]);
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    expect(resultsOf(fresh)[0]).toMatchObject({ findingReferences: ["F1"] });
    expect(containingLine(text(fresh), "[F1]", "Original issue")).toBeDefined();
    expect(checkpointFindingReferences(resultsOf(fresh)[0] as Record<string, unknown>)).toEqual([
      "F1",
    ]);

    const second = await startFollowUp(current, conversationId, 1);
    inspectTarget(second.child);
    await submitSuccess(
      second.child,
      "SECOND REVIEW",
      [],
      [
        {
          reference: "F1",
          disposition: "resolved",
          explanation: "Verified the original fix.",
        },
      ],
    );
    const secondResult = resultsOf(await second.pending)[0];
    expect(secondResult?.reconciliation).toHaveLength(1);
    expect(secondResult?.obligations).toEqual([]);
    expect(secondResult).toMatchObject({ findingReferences: [] });

    const third = await startFollowUp(current, conversationId, 2);
    const thirdPacket = String(third.child.session.prompt.mock.calls[0]?.[0] ?? "");
    expect(thirdPacket).not.toContain("Original issue");
    inspectTarget(third.child);
    await submitSuccess(third.child, "THIRD REVIEW", [], []);
    const thirdResult = resultsOf(await third.pending)[0];
    expect(thirdResult?.reconciliation).toEqual([]);
    expect(thirdResult?.obligations).toEqual([]);
    expect(thirdResult).toMatchObject({ findingReferences: [] });

    const fourth = await startFollowUp(current, conversationId, 3);
    inspectTarget(fourth.child);
    await submitSuccess(fourth.child, "FOURTH REVIEW", [issue("Later issue")]);
    const fourthOutcome = await fourth.pending;
    const fourthResult = resultsOf(fourthOutcome)[0];
    if (!fourthResult) throw new Error("Missing fourth Review result.");
    expect(fourthResult).toMatchObject({ findingReferences: ["F2"] });
    expect(containingLine(text(fourthOutcome), "[F2]", "Later issue")).toBeDefined();
    expect(text(fourthOutcome)).not.toContain("[F1]");
    expect(checkpointFindingReferences(fourthResult)).toEqual(["F2"]);
    expect(
      (fourthResult.checkpoint as { result: { nextFindingNumber: number } }).result
        .nextFindingNumber,
    ).toBe(3);
  });

  it("rejects damaged checkpoint finding references and numbering without fallback", async () => {
    const current = await startHarness();
    const fresh = await freshReviewWithFindings(current, [issue("First issue")]);
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const latestEntry = reviewRunEntries(current).at(-1);
    if (latestEntry?.type !== "message" || latestEntry.message.role !== "toolResult") {
      throw new Error("Missing stored fresh Review result.");
    }
    const storedTask = (
      latestEntry.message.details as {
        results: Array<{
          checkpoint: { result: { findingReferences?: string[]; nextFindingNumber?: number } };
        }>;
      }
    ).results[0];
    if (!storedTask) throw new Error("Missing stored fresh checkpoint.");
    delete storedTask.checkpoint.result.findingReferences;
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/Saved Review context|Saved Review checkpoint/i);
    expect(current.children).toHaveLength(1);

    storedTask.checkpoint.result.findingReferences = ["F1"];
    storedTask.checkpoint.result.nextFindingNumber = 1;
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/Saved Review context|Saved Review checkpoint/i);
    expect(current.children).toHaveLength(1);

    storedTask.checkpoint.result.nextFindingNumber = 3;
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/Saved Review context|Saved Review checkpoint/i);
    expect(current.children).toHaveLength(1);
  });

  it("reconciles more than 100 carried obligations and preserves them", async () => {
    const current = await startHarness();
    const roundFindings = (round: number) =>
      Array.from({ length: 20 }, (_, index) => issue(`Round ${round} finding ${index + 1}`));
    const fresh = await freshReviewWithFindings(current, roundFindings(1));
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    let latest = resultsOf(fresh)[0];
    if (!latest) throw new Error("Missing fresh Review result.");

    for (let round = 2; round <= 6; round++) {
      const next = await startFollowUp(current, conversationId, round - 1);
      inspectTarget(next.child);
      const references = [...checkpointFindingReferences(latest), ...obligationReferences(latest)];
      await submitSuccess(
        next.child,
        `ROUND ${round}`,
        roundFindings(round),
        unverified(references),
      );
      latest = resultsOf(await next.pending)[0];
      if (!latest) throw new Error(`Missing round ${round} Review result.`);
    }
    expect(obligationReferences(latest)).toHaveLength(100);
    expect(checkpointFindingReferences(latest)).toHaveLength(20);

    const final = await startFollowUp(current, conversationId, 6);
    inspectTarget(final.child);
    const finalReferences = [
      ...checkpointFindingReferences(latest),
      ...obligationReferences(latest),
    ];
    expect(finalReferences).toHaveLength(120);
    await submitSuccess(
      final.child,
      "FINAL REVIEW",
      [],
      finalReferences.map((reference, index) => ({
        reference,
        disposition: index < 20 ? ("resolved" as const) : ("unverified" as const),
        explanation:
          index < 20 ? "Verified the reported fix." : "Still cannot verify this obligation.",
      })),
    );
    const finalResult = resultsOf(await final.pending)[0];
    expect(finalResult).toMatchObject({ status: "completed", verdict: "incomplete" });
    expect(finalResult?.findings).toEqual([]);
    expect(obligationReferences(finalResult as Record<string, unknown>)).toHaveLength(100);
  });

  it("keeps fresh Reviewer packets, submission schemas, and results free of reconciliation", async () => {
    const current = await startHarness();
    const first = await startReview(current, { target: {}, tasks: [stateTask()] }, 0);
    const packet = String(first.child.session.prompt.mock.calls[0]?.[0] ?? "");
    expect(packet).not.toMatch(/predecessor findings/i);
    expect(packet).not.toContain("Reconcile each reference");
    const { inputs } = reviewerInputsForChild(sdk, first.child);
    const submitTool = inputs.customTools.find((tool) => tool.name === "submit_review");
    if (!submitTool) throw new Error("Missing submit_review.");
    expect(JSON.stringify(submitTool.parameters)).not.toContain("reconciliation");
    inspectTarget(first.child);
    await submitSuccess(first.child, "FRESH REVIEW", [issue("Fresh finding")]);
    const fresh = await first.pending;
    const result = resultsOf(fresh)[0];
    expect(result).toMatchObject({ status: "completed", verdict: "pass_with_findings" });
    expect(result).not.toHaveProperty("reconciliation");
    expect(result).not.toHaveProperty("obligations");
    expect(text(fresh)).not.toContain("Predecessor reconciliation");
  });
});
