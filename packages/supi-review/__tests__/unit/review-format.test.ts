import { describe, expect, it } from "vitest";
import { formatReviewBatch, formatReviewDelivery } from "../../src/tool/review_run/format.ts";
import type { ReviewBatchDetails, ReviewTaskResult } from "../../src/types.ts";
import {
  completedResult,
  containingLine,
  finding,
  followUpReconciliation,
} from "../helpers/review-fixtures.ts";

const details: ReviewBatchDetails = {
  kind: "review-batch",
  snapshot: {
    requestedTarget: {},
    target: {
      fromCommit: "a".repeat(40),
      toCommit: "a".repeat(40),
      includeUncommittedChanges: true,
    },
    title: "Filesystem changes",
    changes: [{ status: "M", path: "src/a.ts", additions: 1, deletions: 0 }],
    diffHash: "b".repeat(64),
    stats: { files: 1, additions: 1, deletions: 0 },
  },
  review: { tasks: [{ id: "task", instructions: "Review.", mode: "change" }] },
  workspaceReceipt: {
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
  results: [
    {
      status: "completed",
      taskId: "task",
      mode: "change",
      modelId: "provider/model",
      requestedThinkingLevel: "max",
      effectiveThinkingLevel: "max",
      packetHash: "c".repeat(64),
      verdict: "issues",
      findingCounts: {
        total: 1,
        blocking: 1,
        nonBlocking: 0,
        byImpact: { low: 0, medium: 0, high: 1 },
      },
      summary: "Found one.",
      criteriaCoverage: { status: "complete" },
      findings: [
        finding("Bug", {
          description: "Broken.",
          blocksAcceptance: true,
          impact: "high",
          confidence: 1,
        }),
      ],
    },
  ],
};

describe("formatReviewBatch", () => {
  it("renders resolved target facts, Review Mode, and independent task verdicts", () => {
    const output = formatReviewBatch(details);

    expect(output).toContain("from aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(output).toContain("to aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(output).toContain("uncommitted changes included");
    expect(output).toContain("Focus: repository-wide review");
    expect(output).toContain("Review Mode: change");
    expect(output).toContain("Verdict: ISSUES");
    expect(output).not.toContain("Finding Scope");
    expect(output).not.toContain("Packet SHA-256:");
    expect(output).not.toContain("Model: provider/model");
    expect(output).not.toContain("Usage:");
    expect(output).not.toContain("Review ID:");
    expect(output).toContain("- [task#0] Bug [blocking;");

    const scopedOutput = formatReviewBatch({
      ...details,
      scope: { paths: ["src/a.ts", "docs/review guide.md"] },
    });
    expect(scopedOutput).toContain('Focus: path focus\n- "src/a.ts"\n- "docs/review guide.md"');
    expect(scopedOutput).not.toContain('"src/a.ts", "docs/review guide.md"');
  });

  it("shows original finding references even without a measured Review ID", () => {
    const measured = formatReviewBatch({ ...details, executionId: "review-execution" });
    expect(measured).toContain("Review ID: review-execution");
    expect(measured).toContain("- [task#0] Bug [blocking;");
    expect(formatReviewBatch(details)).not.toContain("Review ID:");
  });

  it("shows stable per-task F# references beside current findings on a fresh round", () => {
    const result: ReviewTaskResult = {
      ...completedResult(details.results[0]),
      findings: [finding("First issue", { blocksAcceptance: true }), finding("Second issue")],
      findingCounts: {
        total: 2,
        blocking: 1,
        nonBlocking: 1,
        byImpact: { low: 0, medium: 2, high: 0 },
      },
      findingReferences: ["F1", "F2"],
    };
    const measured = formatReviewBatch({
      ...details,
      executionId: "review-execution",
      results: [result],
    });

    expect(containingLine(measured, "[task#0]", "[F1]", "First issue")).toContain("blocking");
    expect(containingLine(measured, "[task#1]", "[F2]", "Second issue")).toContain("non-blocking");
    expect(measured).toContain("Findings: 2 total · 1 blocking · 1 non-blocking");
    expect(measured).not.toContain("Findings: 3 total");

    const unmeasured = formatReviewBatch({ ...details, results: [result] });
    expect(containingLine(unmeasured, "[F1]", "First issue")).toBeDefined();
    expect(unmeasured).toContain("[task#1] [F2]");
    expect(formatReviewBatch(details)).not.toContain("[F1]");

    const inconsistent: ReviewTaskResult = {
      ...completedResult(details.results[0]),
      findingReferences: ["F1", "F2"],
    };
    expect(formatReviewBatch({ ...details, results: [inconsistent] })).not.toContain("[F1]");
  });

  it("hides invalid finding references and open links from damaged results", () => {
    const base: ReviewTaskResult = {
      ...completedResult(details.results[0]),
      verdict: "issues",
      findingCounts: {
        total: 1,
        blocking: 1,
        nonBlocking: 0,
        byImpact: { low: 0, medium: 0, high: 1 },
      },
      summary: "Second review.",
      findings: [finding("New regression", { blocksAcceptance: true })],
      ...followUpReconciliation(),
    };
    for (const findingReferences of [["not-a-reference"], ["F1"], ["F5", "F6"]]) {
      const output = formatReviewBatch({
        ...details,
        results: [{ ...base, findingReferences }],
      });
      expect(output).toContain("New regression");
      expect(containingLine(output, "Moved issue")).toContain("current finding 1");
      for (const reference of findingReferences) {
        expect(output).not.toContain(`[${reference}]`);
      }
    }

    const twoFindings = [
      finding("First issue", { blocksAcceptance: true }),
      finding("Second issue"),
    ];
    for (const findingReferences of [
      ["F1", "F1"],
      ["F2", "F1"],
    ]) {
      const output = formatReviewBatch({
        ...details,
        results: [
          {
            ...base,
            findings: twoFindings,
            reconciliation: [],
            obligations: [],
            findingCounts: {
              total: 2,
              blocking: 1,
              nonBlocking: 1,
              byImpact: { low: 0, medium: 2, high: 0 },
            },
            findingReferences,
          },
        ],
      });
      expect(output).toContain("First issue");
      expect(output).toContain("Second issue");
      expect(output).not.toContain("[F1]");
      expect(output).not.toContain("[F2]");
    }
  });

  it("matches checkpoint F# numbering and open links while keeping history separate", () => {
    const result: ReviewTaskResult = {
      ...completedResult(details.results[0]),
      verdict: "issues",
      findingCounts: {
        total: 1,
        blocking: 1,
        nonBlocking: 0,
        byImpact: { low: 0, medium: 0, high: 1 },
      },
      summary: "Second review.",
      findings: [finding("New regression", { blocksAcceptance: true })],
      ...followUpReconciliation(),
      findingReferences: ["F5"],
    };
    const output = formatReviewBatch({ ...details, results: [result] });
    const currentSection = output.slice(
      output.indexOf("Current findings:"),
      output.indexOf("Predecessor reconciliation:"),
    );

    expect(containingLine(currentSection, "[F5]", "New regression")).toContain("blocking");
    const openLine = containingLine(output, "F1", "Moved issue");
    expect(openLine).toContain("F1 → F5");
    expect(openLine).toContain("open");
    expect(openLine).not.toContain("current finding 1");
    expect(openLine).toContain("New regression");
    const obligationLine = containingLine(output, "F4", "Unverified issue");
    expect(obligationLine).toContain("unverified");
    expect(obligationLine).toContain("carried");
    expect(output).toContain("Findings: 1 total · 1 blocking");
    expect(output).not.toContain("Findings: 5 total");
  });

  it("groups repeated issue selections by full identity and shortens only the overview", () => {
    const issue = {
      githubIssue: "owner/repo#7",
      url: "https://github.com/owner/repo/issues/7",
      fetchedAt: "2026-03-01T10:00:00.000Z",
      sha256: "d".repeat(64),
      selections: [["UI", "Rules"]],
      excerptSha256: "e".repeat(64),
    };
    const sources = [
      issue,
      { ...issue },
      { ...issue, selections: [null], excerptSha256: "f".repeat(64) },
      { ...issue, sha256: `${"d".repeat(12)}${"1".repeat(52)}` },
    ];
    const tasks = ["spec", "ui", "all", "other"].map((id) => ({ ...details.review.tasks[0], id }));
    const { full, overview } = formatReviewDelivery(
      {
        ...details,
        review: { tasks },
        results: tasks.map(({ id }, i) => ({
          ...details.results[0],
          taskId: id,
          issueSources: [sources[i]],
        })),
      },
      {},
    );
    for (const output of [full, overview]) {
      expect(output.split(issue.url)).toHaveLength(3);
      expect(containingLine(output, "spec", "ui", "Rules")).toContain("e".repeat(12));
      expect(containingLine(output, "all", "Entire issue")).toContain("f".repeat(12));
      expect(containingLine(output, "other", "Rules")).not.toContain("spec");
    }
    for (const source of sources) {
      expect(full).toContain(source.sha256);
      expect(full).toContain(source.excerptSha256);
      expect(overview).toContain(source.sha256.slice(0, 12));
      expect(overview).not.toContain(source.sha256.slice(0, 13));
      expect(overview).not.toContain(source.excerptSha256.slice(0, 13));
    }
  });

  it("reports follow-up Review Criteria changes ahead of task findings", () => {
    const output = formatReviewBatch({
      ...details,
      results: [
        {
          ...details.results[0],
          criteriaChanges: [
            {
              kind: "profile-origin",
              profile: "standards",
              previous: "package",
              current: "project",
            },
            { kind: "packaged-criteria", path: "profiles/change.md", status: "removed" },
            {
              kind: "criteria-file",
              path: "rules.md",
              status: "changed",
              previousSelections: [["UI"]],
              currentSelections: [["Forms"]],
            },
            { kind: "instruction-file", path: "CLAUDE.md", status: "added" },
          ],
        },
      ],
    });

    expect(containingLine(output, 'Review Profile "standards"')).toMatch(/package.*project/);
    expect(containingLine(output, 'Packaged criteria "profiles/change.md"')).toContain("removed");
    const source = containingLine(output, 'Review Criteria source "rules.md"');
    expect(source).toContain("changed");
    expect(source).toContain("UI");
    expect(source).toContain("Forms");
    expect(containingLine(output, 'Repository instruction file "CLAUDE.md"')).toContain("added");
    expect(output.indexOf('Review Criteria source "rules.md"')).toBeLessThan(output.indexOf("Bug"));
  });

  it("uses an after-state title for an all-state filesystem Review", () => {
    const output = formatReviewBatch({
      ...details,
      snapshot: { ...details.snapshot, title: "Current filesystem" },
      review: { tasks: [{ id: "state", instructions: "Review.", mode: "state" }] },
      results: [{ ...details.results[0], taskId: "state", mode: "state" }],
    });

    expect(output).toContain("Target: Current filesystem");
    expect(output).not.toContain("Target: Filesystem changes");
  });

  it("presents predecessor reconciliation and obligations separately from current findings", () => {
    const followUpResult: ReviewTaskResult = {
      ...completedResult(details.results[0]),
      verdict: "issues",
      findingCounts: {
        total: 1,
        blocking: 1,
        nonBlocking: 0,
        byImpact: { low: 0, medium: 0, high: 1 },
      },
      summary: "Second review.",
      findings: [finding("New regression", { blocksAcceptance: true })],
      conversationId: "review-abc",
      ...followUpReconciliation(),
    };
    const output = formatReviewBatch({ ...details, results: [followUpResult] });

    expect(output.match(/^Findings:/gm)).toHaveLength(1);
    expect(output).toContain("Findings: 1 total · 1 blocking");
    expect(output).toContain("Current findings:");
    expect(output).toContain("New regression");
    expect(output).toContain("Predecessor reconciliation:");
    expect(output.indexOf("Current findings:")).toBeLessThan(
      output.indexOf("Predecessor reconciliation:"),
    );
    const openLine = containingLine(output, "F1", "Moved issue");
    expect(openLine).toContain("open");
    expect(openLine).toContain("current finding 1");
    expect(openLine).toContain("New regression");
    expect(output).toContain("Still missing after the move.");
    expect(containingLine(output, "F2", "Old issue")).toContain("resolved");
    expect(output).toContain("Verified the fix.");
    expect(containingLine(output, "F3", "Removed issue")).toContain("not_applicable");
    expect(output).toContain("The flagged code was removed.");
    const unverifiedLine = containingLine(output, "F4", "Unverified issue");
    expect(unverifiedLine).toContain("unverified");
    expect(unverifiedLine).toContain("carried");
    expect(output).toContain("The generated artifact is unavailable.");
    expect(output).not.toContain("Findings: 4 total");
    const conversationLine = containingLine(output, "Conversation", "review-abc");
    expect(conversationLine).toContain("review_run");
    expect(conversationLine).toContain("Review Follow-up");
  });

  it("explains carried obligations without current findings and how to follow up", () => {
    const followUpResult: ReviewTaskResult = {
      ...completedResult(details.results[0]),
      verdict: "incomplete",
      findingCounts: {
        total: 0,
        blocking: 0,
        nonBlocking: 0,
        byImpact: { low: 0, medium: 0, high: 0 },
      },
      summary: "Obligations only.",
      findings: [],
      conversationId: "review-xyz",
      obligations: followUpReconciliation().obligations,
    };
    const output = formatReviewBatch({ ...details, results: [followUpResult] });

    expect(output).toContain("Verdict: INCOMPLETE");
    expect(output).not.toContain("Current findings:");
    expect(output).toContain("Predecessor reconciliation:");
    const obligationLine = containingLine(output, "F4", "Unverified issue");
    expect(obligationLine).toContain("unverified");
    expect(obligationLine).toContain("carried");
    expect(output).toContain("The generated artifact is unavailable.");
    const conversationLine = containingLine(output, "Conversation", "review-xyz");
    expect(conversationLine).toContain("review_run");
    expect(conversationLine).toContain("Review Follow-up");
  });
});
