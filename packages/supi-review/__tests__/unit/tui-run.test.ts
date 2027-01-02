import { validateToolArguments } from "@earendil-works/pi-ai";
import { type Theme, truncateHead } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createMarkedTheme } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it } from "vitest";
import { renderReviewCollection, renderReviewText } from "../../src/background/render.ts";
import { buildReviewCompletionNotice } from "../../src/tool/agent_result/result.ts";
import { formatReviewBatch } from "../../src/tool/review_run/format.ts";
import { renderRunCall, renderRunResult } from "../../src/tool/review_run/render.ts";
import { reviewRunSpec } from "../../src/tool/review_run/spec.ts";
import type { ReviewBatchDetails, ReviewTaskResult } from "../../src/types.ts";
import {
  completedResult,
  containingLine,
  stateReview as details,
  finding,
  followUpReconciliation,
} from "../helpers/review-fixtures.ts";

const theme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as unknown as Theme;

describe("review_run TUI", () => {
  it("shows resume budgets at launch, during inspection and on delivery, with IDs on expansion", () => {
    const resumeInfo = {
      model: "test/pinned",
      thinkingLevel: "low" as const,
      timeoutMs: 120000,
      slot: 2,
      originalExecutionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      primaryExecutionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    };
    for (const expanded of [false, true]) {
      const options = { expanded, isPartial: false };
      const batch = { ...details, resumeInfo };
      const start = { mode: "background", batchId: "batch", resumeInfo };
      const progress = { taskIds: ["review"], resumeInfo };
      for (const view of [
        renderRunResult({ details: start }, options, theme),
        renderRunResult({ details: progress }, { expanded, isPartial: true }, theme),
        renderReviewCollection({ content: [], details: batch }, options, theme),
      ]) {
        const output = view.render(96).join("\n");
        expect(output).toContain("test/pinned");
        expect(output).toContain("120 s");
        expect(output.includes(resumeInfo.originalExecutionId)).toBe(expanded);
        expect(output.includes(resumeInfo.primaryExecutionId)).toBe(expanded);
      }
    }
  });

  it("explains incomplete criteria even when the verification scope is complete", () => {
    const { verdict: _verdict, ...base } = completedResult(details.results[0]);
    const task = {
      ...base,
      mode: "change",
      assessment: "verification",
      outcome: "incomplete",
      coverage: { status: "complete", checked: "Parser", excluded: "Consumers" },
      criteriaCoverage: { status: "incomplete", reason: "Missing API contract" },
      reconciliation: [],
      obligations: [],
      accepted: [],
      reopened: [],
    } satisfies ReviewTaskResult;
    const render = (result: ReviewTaskResult, expanded: boolean) =>
      renderRunResult(
        { details: { ...details, results: [result] } },
        { expanded, isPartial: false },
        createMarkedTheme() as unknown as Theme,
      )
        .render(240)
        .join("\n");
    const replay = {
      ...task,
      conversationId: "review-rebased",
      matchesCommit: true,
      rebasedVerification: true as const,
      criteriaCoverage: { status: "complete" as const },
    };
    for (const outcome of ["verified", "full_review_required"] as const) {
      const output = render({ ...replay, outcome }, true);
      expect(output).toContain("fresh review");
      expect(output).not.toContain("continue (full)");
      expect(output.includes("verify (partial)")).toBe(outcome === "verified");
    }
    const compact = render(task, false);
    expect(compact).toContain("[warning]Partial · Incomplete");
    expect(compact).toContain("Missing API contract");
    const long = {
      ...task,
      coverage: {
        ...task.coverage,
        status: "incomplete" as const,
        reason: `Missing callers: ${"unknown, ".repeat(30)}last caller`,
      },
    };
    const preview = containingLine(render(long, false), "Missing callers");
    expect(preview).not.toContain("last caller");
    expect(preview).toContain("…");
    expect(preview).not.toContain("\x1b[0m");
    const expanded = render(long, true);
    expect(expanded.match(/Missing callers/g)).toHaveLength(1);
    expect(expanded).toContain("last caller");
    expect(expanded.match(/Missing API contract/g)).toHaveLength(1);
  });

  it("keeps partial escalation and delivery visible before long sibling reports", () => {
    const { verdict: _verdict, ...base } = completedResult(details.results[0]);
    const partial: ReviewTaskResult = {
      ...base,
      taskId: "fixes",
      mode: "change",
      assessment: "verification",
      outcome: "full_review_required",
      coverage: {
        status: "unbounded",
        reason: `Unknown callers: ${"dynamic lookup, ".repeat(14)}including plugin exports.`,
        checked: "Parser",
        excluded: "Consumers",
      },
      summary: "Further inspection needed.",
      findings: [finding("Parser regression", { blocksAcceptance: true })],
      findingCounts: {
        total: 1,
        blocking: 1,
        nonBlocking: 0,
        byImpact: { high: 0, medium: 1, low: 0 },
      },
      obligations: [],
      reconciliation: [
        {
          reference: "F2",
          disposition: "resolved",
          explanation: "Local fix confirmed.",
          finding: finding("Old blocker", { blocksAcceptance: true }),
        },
      ],
      accepted: [
        {
          reference: "F1",
          disposition: "accepted",
          explanation: "Legacy support waived.",
          authorization: "private quote",
          finding: finding("Old limitation"),
        },
      ],
      reopened: [],
    };
    const batch: ReviewBatchDetails = {
      ...details,
      workspaceReceipt: {
        ...details.workspaceReceipt,
        toCommit: "b".repeat(40),
        includeUncommittedChanges: false,
      },
      review: {
        tasks: [...details.review.tasks, { id: "fixes", mode: "change", instructions: "Verify" }],
      },
      results: [partial],
    };
    const collection = {
      ...batch,
      complete: false,
      reviewerModels: { state: "provider/pending", fixes: "provider/done" },
      delivery: [{ taskId: "fixes", status: "repeat" as const }],
    };
    const mixed = {
      ...collection,
      complete: true,
      results: [{ ...completedResult(details.results[0]), summary: "x\n".repeat(2500) }, partial],
      delivery: [...collection.delivery, { taskId: "state", status: "new" as const }],
    };
    const head = truncateHead(formatReviewBatch(mixed));
    expect(head.truncated).toBe(true);
    expect(containingLine(head.content, "state", "new")).toContain("PASS");
    expect(containingLine(head.content, "fixes", "repeat")).toContain("full_review_required");
    expect(head.content).toContain("Parser regression");
    expect(head.content).toContain("Consumers");
    expect(containingLine(head.content, "Old blocker")).toMatch(/reassess/i);

    for (const expanded of [false, true]) {
      const options = { expanded, isPartial: false };
      const foreground = renderRunResult({ details: batch }, options, theme).render(240).join("\n");
      const background = renderReviewCollection(
        { content: [], details: collection },
        options,
        theme,
      )
        .render(240)
        .join("\n");
      const heading = containingLine(background, "still running");
      expect(heading).toContain("provider/pending");
      expect(heading).not.toContain("provider/done");
      expect(heading).toMatch(/assigned/i);
      expect(background).toContain("repeat");
      expect(background).toContain("state");
      expect(background).not.toContain("Review Finished");
      expect(foreground).not.toContain("repeat");
      for (const output of [foreground, background]) {
        expect(output).toContain("Partial · Full review required");
        expect(output).toContain("Reassess prior blocker F2: Old blocker");
        expect(output).not.toContain("PASS");
        expect(output).toContain("Parser regression");
        expect(output).toContain("Unknown callers");
        const occurrences = Number(expanded);
        expect(output.match(/including plugin exports\./g) ?? []).toHaveLength(occurrences);
        expect(output.match(/Checked: Parser/g) ?? []).toHaveLength(occurrences);
        expect(output.match(/Excluded: Consumers/g) ?? []).toHaveLength(occurrences);
        expect(output).toContain("1 accepted");
        expect(output.includes("b".repeat(40))).toBe(expanded);
        expect(output.includes("committed state only")).toBe(expanded);
        if (!expanded) expect(output).toContain("+2 / -1");
        expect(output).not.toContain("private quote");
      }
      expect(background.includes("Legacy support waived")).toBe(expanded);
    }
    const marked = createMarkedTheme() as unknown as Theme;
    for (const expanded of [false, true]) {
      const render = (task: ReviewTaskResult) =>
        renderRunResult(
          { details: { ...batch, results: [task] } },
          { expanded, isPartial: false },
          marked,
        )
          .render(240)
          .join("\n");
      expect(render(partial)).toContain("[warning]Partial · Full review required");
      const issues = render({
        ...partial,
        outcome: "issues",
        coverage: { ...partial.coverage, status: "complete" },
      });
      expect(issues).toContain("[error]Partial · Issues");
      expect(issues).toContain("[error]Blocking: Parser regression");
      expect(issues).toContain("[muted]1 accepted (not fixed)");
    }
    const report = formatReviewBatch(batch);
    expect(report).toContain("Partial verification: full_review_required");
    expect(report.match(/including plugin exports\./g)).toHaveLength(1);
    expect(report).toContain("Consumers");
    expect(report).not.toContain("private quote");
  });

  it.each([
    [
      "a current filesystem state batch",
      { tasks: [{ mode: "state" }] },
      "requested target: current filesystem · task modes: state · repository-wide",
    ],
    [
      "a committed requested range",
      {
        target: { committed: { from: "base", to: "HEAD" } },
        tasks: [{ mode: "change" }],
      },
      'requested target: from "base" · to "HEAD" · uncommitted changes excluded · task modes: change · repository-wide',
    ],
    [
      "a committed range with a default after endpoint",
      { target: { committed: { from: "main" } }, tasks: [{ mode: "change" }] },
      'requested target: from "main" · default to "HEAD" · uncommitted changes excluded · task modes: change · repository-wide',
    ],
    [
      "a historical requested state",
      { target: { committed: { to: "v1.2.3" } }, tasks: [{ mode: "state" }] },
      'requested target: to "v1.2.3" · uncommitted changes excluded · task modes: state · repository-wide',
    ],
    [
      "a batch with both task modes",
      {
        target: { workingTree: { from: "base" } },
        paths: ["src/a.ts", "docs"],
        tasks: [{ mode: "change" }, { mode: "state" }],
      },
      'requested target: from "base" · uncommitted changes included · task modes: change, state · path focus: 2 paths',
    ],
  ])("renders requested target facts, task modes, and scope for %s", (_name, args, expected) => {
    const output = renderRunCall(args, theme).render(200).join("\n");

    expect(output).toContain(expected);
    expect(output).not.toContain("resolved");
  });

  it("keeps sensitive or oversized revisions out of call headers", () => {
    const committed = renderRunCall(
      {
        target: {
          committed: { from: "token=private-value", to: "Authorization: Bearer private-key" },
        },
      },
      theme,
    )
      .render(240)
      .join("\n");
    expect(committed).toContain("from [REDACTED]");
    expect(committed).toContain("to [REDACTED]");
    expect(committed).not.toContain("private-");

    const workingTree = renderRunCall(
      { target: { workingTree: { from: "x".repeat(4_000) } } },
      theme,
    )
      .render(160)
      .join("\n");
    expect(workingTree).toContain("from");
    expect(workingTree).toContain("omitted");
    expect(workingTree).not.toContain("xxxx");
  });

  it.each([
    [
      "a partial verification",
      { tasks: [{ verify: { conversationId: "review-abc" } }] },
      ["task modes: inherited from Fix Verification", "scope: inherited from Fix Verification"],
    ],
    [
      "a follow-up only",
      { target: {}, tasks: [{ continue: { conversationId: "review-abc" } }] },
      ["task modes: inherited from Review Follow-up", "scope: inherited from Review Follow-up"],
    ],
    [
      "mixed fresh and follow-up tasks without paths",
      { tasks: [{ mode: "state" }, { continue: { conversationId: "review-abc" } }] },
      [
        "task modes: state, inherited from Review Follow-up",
        "scope: inherited from Review Follow-up",
      ],
    ],
    [
      "mixed fresh and follow-up tasks with supplied scope",
      {
        paths: ["src/a.ts", "docs"],
        tasks: [{ mode: "change" }, { continue: { conversationId: "review-abc" } }],
      },
      ["task modes: change, inherited from Review Follow-up", "path focus: 2 paths"],
    ],
  ])("marks inherited task modes and scope in call headers for %s", (_name, args, facts) => {
    const output = renderRunCall(args, theme).render(200).join("\n");

    for (const fact of facts) expect(output).toContain(fact);
    expect(output).not.toContain("task modes: unspecified");
    if (!("paths" in args)) expect(output).not.toContain("repository-wide");
  });

  it("keeps the reviewer visible from progress and background start through collection", () => {
    const reviewerModelId = "provider/primary";
    const options = { expanded: false, isPartial: false };
    const start = { mode: "background", batchId: "batch", reviewerModelId };
    expect(renderRunResult({ details: start }, options, theme).render(80).join("\n")).toContain(
      reviewerModelId,
    );
    expect(
      renderRunResult({ details: { reviewerModelId } }, { ...options, isPartial: true }, theme)
        .render(80)
        .join("\n"),
    ).toContain(reviewerModelId);
    const collected = renderReviewCollection({ content: [], details }, options, theme);
    expect(collected.render(80).join("\n")).toContain("provider/reviewer");
  });

  it("fits a successful group on narrow screens and keeps exact identities in the expanded receipt", () => {
    const from = "a".repeat(40);
    const to = "b".repeat(64);
    const call = renderRunCall(
      { target: { committed: { from, to } }, secondOpinions: { slots: [1] } },
      theme,
    )
      .render(92)
      .join("\n");
    expect(call).toContain("aaaaaaa..bbbbbbb");
    expect(call).not.toContain(from);
    const start = {
      mode: "background",
      batchId: "primary-id",
      reviewerModelId: "claude-code/claude-opus-5-6",
      targetTitle: "Changes aaaaaaa..bbbbbbb",
      workspaceReceipt: { fromCommit: from, toCommit: to, includeUncommittedChanges: false },
      secondOpinions: [
        {
          slot: 1,
          status: "started",
          model: "opencode-go/deepseek-v4.1-flash",
          batchId: "other-id",
        },
      ],
    };
    const render = (expanded: boolean, width: number) =>
      renderRunResult({ details: start }, { expanded, isPartial: false }, theme)
        .render(width)
        .join("\n");
    const compact = render(false, 48);
    expect(compact).toContain("Background Reviews started");
    expect(compact.match(/started/g)).toHaveLength(1);
    expect(containingLine(compact, "Slot 1")).toContain("deepseek-v4.1-flash");
    expect(compact).not.toContain(to);
    const expanded = render(true, 120);
    for (const detail of [from, to, "opencode-go/deepseek-v4.1-flash", "other-id"])
      expect(expanded).toContain(detail);
  });

  it("keeps grouped starts and failures distinct without repeating the shared scope", () => {
    const call = renderRunCall(
      {
        paths: ["src"],
        secondOpinions: { slots: [1, 3, 4], instructions: "private assignment" },
      },
      theme,
    )
      .render(160)
      .join("\n");
    expect(call).toContain("3 second opinions");
    expect(call.match(/path focus/g)).toHaveLength(1);
    expect(call).not.toContain("private assignment");

    const start = {
      mode: "background",
      batchId: "batch-main",
      executionId: "run-main",
      reviewerModelId: "provider/main",
      targetTitle: "Shared target",
      workspaceReceipt: details.workspaceReceipt,
      secondOpinions: [
        {
          slot: 1,
          model: "provider/other",
          status: "started",
          batchId: "batch-other",
          executionId: "run-other",
        },
        { slot: 3, status: "failed", reason: "No model\n token=private-key" },
        { slot: 4, status: "aborted", reason: "Recovery: rm -rf '/tmp/two  spaces'" },
      ],
    };
    for (const expanded of [false, true]) {
      const view = renderRunResult({ details: start }, { expanded, isPartial: false }, theme);
      const output = view.render(120).join("\n");
      expect(containingLine(output, "Primary", "started")).toContain("provider/main");
      expect(containingLine(output, "Slot 1", "started")).toContain("provider/other");
      expect(containingLine(output, "Slot 3", "failed")).toContain("No model");
      expect(output).not.toContain("private-key");
      expect(containingLine(output, "Slot 4")).toContain("aborted");
      if (expanded) expect(output).toContain("'/tmp/two  spaces'");
      expect(output.match(/Shared target/g)).toHaveLength(1);
      for (const id of ["batch-main", "run-main", "batch-other", "run-other"]) {
        expect(output.includes(id)).toBe(expanded);
      }
      expect(view.render(32).every((row) => visibleWidth(row) <= 32)).toBe(true);
    }
  });

  it("pairs each task with its routed reviewer during progress", () => {
    const reviewerModels = { audit: "provider/a", states: "provider/b" };
    for (const expanded of [false, true]) {
      const output = renderRunResult(
        { details: { reviewerModels } },
        { expanded, isPartial: true },
        theme,
      )
        .render(100)
        .join("\n");
      expect(output).toContain("audit: provider/a");
      expect(output).toContain("states: provider/b");
    }
  });

  it("shows the submitting recovery model in compact results and notices, not rejected switches", () => {
    const task: ReviewTaskResult = {
      ...completedResult(details.results[0]),
      submissionRecovery: {
        status: "succeeded",
        guardTrigger: "duplicate_submission",
        attempts: [
          { modelId: "provider/unavailable", outcome: "model-switch-failed" },
          { modelId: "provider/recovery", outcome: "submitted" },
        ],
      },
    };
    const options = { expanded: false, isPartial: false };
    const report = renderRunResult({ details: { ...details, results: [task] } }, options, theme);
    const notice = renderReviewText(buildReviewCompletionNotice("batch", [task]), options, theme);
    const expanded = renderRunResult(
      { details: { ...details, results: [task] } },
      { ...options, expanded: true },
      theme,
    );
    expect(expanded.render(160).join("\n")).toContain("duplicate submission");
    for (const component of [report, notice]) {
      const output = component.render(160).join("\n");
      expect(output).toContain("provider/reviewer");
      expect(output).toContain("provider/recovery");
      expect(output).not.toContain("provider/unavailable");
      expect(output).not.toContain("Collect the report");
    }
  });

  it("shows assigned models with task status rather than collection instructions while waiting", () => {
    const wait = renderReviewCollection(
      {
        content: [{ type: "text", text: "do not poll" }],
        details: {
          taskStates: [{ taskId: "audit", status: "running" }],
          reviewerModelId: "provider/a",
        },
      },
      { expanded: false, isPartial: true },
      theme,
    )
      .render(100)
      .join("\n");
    expect(wait).toMatch(/audit.*running.*assigned.*provider\/a/i);
    expect(wait).not.toContain("do not poll");
  });

  it("shows task Review Mode, scope focus, and resolved workspace facts", () => {
    const scopedDetails: ReviewBatchDetails = { ...details, scope: { paths: ["src/a.ts"] } };
    const output = renderRunResult(
      { content: [], details: scopedDetails },
      { expanded: true, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");

    expect(output).toContain("state (state)");
    expect(output).toContain("Thinking: max");
    expect(output).toContain("focus: path focus: 1 path");
    expect(output).toContain("workspace: verified · from");
  });

  it("shows criteria changes in the expanded TUI and counts them when collapsed", () => {
    const changed: ReviewBatchDetails = {
      ...details,
      results: [
        {
          ...details.results[0],
          issueSources: [
            {
              githubIssue: "owner/repo#7",
              url: "https://github.com/owner/repo/issues/7",
              fetchedAt: "2026-03-01T10:00:00.000Z",
              sha256: "d".repeat(64),
              selections: [["Acceptance"]],
              excerptSha256: "e".repeat(64),
            },
          ],
          criteriaChanges: [
            {
              kind: "profile-origin",
              profile: "standards",
              previous: "package",
              current: "project",
            },
            {
              kind: "criteria-file",
              path: "rules.md",
              status: "changed",
              previousSelections: [null],
              currentSelections: [["Forms"]],
            },
            { kind: "instruction-file", path: "CLAUDE.md", status: "removed" },
          ],
        },
      ],
    };
    const expanded = renderRunResult(
      { content: [], details: changed },
      { expanded: true, isPartial: false },
      createMarkedTheme() as unknown as Theme,
    )
      .render(200)
      .join("\n");

    expect(containingLine(expanded, 'Review Profile "standards"')).toMatch(/package.*project/);
    const sourceLine = containingLine(expanded, 'Review Criteria source "rules.md"');
    expect(containingLine(expanded, "owner/repo#7")).toContain("[dim]");
    expect(containingLine(expanded, "Acceptance")).toContain("[dim]");
    expect(sourceLine).toContain("[warning]");
    expect(sourceLine).toContain("changed");
    expect(sourceLine).toContain("Forms");
    expect(containingLine(expanded, 'Repository instruction file "CLAUDE.md"')).toContain(
      "removed",
    );

    const collapsed = renderRunResult(
      { content: [], details: changed },
      { expanded: false, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");
    expect(collapsed).toContain("3 criteria changes");
    expect(collapsed).not.toContain("rules.md");
  });

  it("shows a completed task's conversation reference and how to continue in the expanded view", () => {
    const followUpDetails: ReviewBatchDetails = {
      ...details,
      results: [
        {
          ...completedResult(details.results[0]),
          conversationId: "review-abc",
        },
      ],
    };
    const expanded = renderRunResult(
      { content: [], details: followUpDetails },
      { expanded: true, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");

    expect(expanded).toContain("state (state)");
    expect(expanded).toContain("review-abc");
    expect(containingLine(expanded, "continue", "full")).toMatch(/latest.*branch/i);
    expect(expanded).not.toMatch(/\bverify\b/i);
  });

  it("shows when the effective thinking level was clamped", () => {
    const output = renderRunResult(
      {
        content: [],
        details: {
          ...details,
          results: [
            {
              ...details.results[0],
              effectiveThinkingLevel: "high",
            },
          ],
        },
      },
      { expanded: true, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");

    expect(output).toContain("Thinking: max clamped to high");
  });

  it("shows the complete message-only amend warning even in a narrow collapsed result", () => {
    const message =
      "Fix Verification unavailable: no code changes to verify. The previous verdict does not carry over to the amended commit.";
    const marked = { ...theme, fg: (color: string, text: string) => `${color}: ${text}` } as Theme;
    for (const expanded of [false, true]) {
      const rows = renderRunResult(
        { content: [{ type: "text", text: message }] },
        { expanded, isPartial: false },
        marked,
        { isError: true },
      ).render(60);
      expect(rows.map((line) => line.trim()).join(" ")).toBe(`warning: ${message}`);
      expect(rows.every((line) => visibleWidth(line) <= 60)).toBe(true);
    }
  });

  it("uses render context for tool failures", () => {
    const output = renderRunResult(
      { content: [], details },
      { expanded: false, isPartial: false },
      theme,
      { isError: true },
    )
      .render(200)
      .join("\n");

    expect(output).toContain("review_run failed");
  });

  it("shows the actionable bounded failure cause in collapsed and expanded views", () => {
    const cause = `Review task mode is required: change or state.\n${"Inspect the task fields. ".repeat(100)}END OF FAILURE`;
    const failure = {
      content: [{ type: "text", text: cause }],
      details: {
        results: [{ checkpoint: { entries: [{ message: { content: "PRIVATE TRANSCRIPT" } }] } }],
      },
    };
    const collapsed = renderRunResult(failure, { expanded: false, isPartial: false }, theme, {
      isError: true,
    }).render(80);
    const collapsedText = collapsed.join("\n");

    expect(collapsedText).toContain("review_run failed");
    expect(collapsedText).toContain("Review task mode is required: change or state.");
    expect(collapsedText).toContain("expand for more");
    expect(collapsedText).not.toContain("END OF FAILURE");
    expect(collapsedText).not.toContain("PRIVATE TRANSCRIPT");
    expect(collapsed.every((row) => visibleWidth(row) <= 80)).toBe(true);

    const expanded = renderRunResult(failure, { expanded: true, isPartial: false }, theme, {
      isError: true,
    }).render(80);
    const expandedText = expanded.join("\n");

    expect(expandedText).toContain("Review task mode is required: change or state.");
    expect(expandedText).toContain("Failure text limited");
    expect(expandedText).not.toContain("END OF FAILURE");
    expect(expanded.length).toBeGreaterThan(collapsed.length);
    expect(expandedText).not.toContain("PRIVATE TRANSCRIPT");
    expect(expanded.every((row) => visibleWidth(row) <= 80)).toBe(true);
  });

  it("shows Pi's validation error without echoing the submitted arguments", () => {
    let cause = "";
    try {
      validateToolArguments(
        { ...reviewRunSpec, description: "Run Review" },
        {
          type: "toolCall",
          name: reviewRunSpec.name,
          id: "invalid-target",
          arguments: {
            target: { committed: { from: "private revision" } },
            tasks: [{ id: "check", mode: "change", instructions: "Private instructions" }],
          },
        },
      );
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      cause = error.message;
    }
    for (const expanded of [false, true]) {
      const output = renderRunResult(
        { content: [{ type: "text", text: cause }] },
        { expanded, isPartial: false },
        theme,
        { isError: true },
      )
        .render(240)
        .join("\n");
      expect(output).toContain("target.committed.from");
      expect(output).not.toContain("Received arguments");
      expect(output).not.toContain("private revision");
      expect(output).not.toContain("Private instructions");
    }
  });

  it("redacts secrets and terminal or bidi controls in failure causes", () => {
    const output = renderRunResult(
      {
        content: [
          {
            type: "text",
            text: 'Invalid token=secret-value {"password":"json-value"} Bearer bearer-value \u001b[2J\u202einput review',
          },
        ],
      },
      { expanded: true, isPartial: false },
      theme,
      { isError: true },
    )
      .render(120)
      .join("\n");

    expect(output).toContain("review_run failed");
    expect(output).toContain("token=[REDACTED]");
    expect(output).toContain('"password":"[REDACTED]"');
    expect(output).toContain("Bearer [REDACTED]");
    expect(output).not.toContain("secret-value");
    expect(output).not.toContain("json-value");
    expect(output).not.toContain("bearer-value");
    expect(output).not.toContain("\u001b");
    expect(output).not.toMatch(/\p{Bidi_Control}/u);
    expect(output).toContain("Invalid");
    expect(output).toContain("input review");
  });

  it("keeps the batch verification call in the expanded view only", () => {
    const followUpId = "fixcheck-example";
    for (const expanded of [false, true]) {
      const rendered = renderRunResult(
        { content: [], details: { ...details, followUpId } },
        { expanded, isPartial: false },
        theme,
      )
        .render(160)
        .join("\n");
      expect(rendered.includes(followUpId)).toBe(expanded);
    }
  });

  it("shows stable F# references beside current findings in the expanded view", () => {
    const result: ReviewTaskResult = {
      ...completedResult(details.results[0]),
      findings: [finding("First issue", { blocksAcceptance: true }), finding("Second issue")],
      findingCounts: {
        total: 2,
        blocking: 1,
        nonBlocking: 1,
        byImpact: { low: 0, medium: 2, high: 0 },
      },
      summary: "Two findings.",
      findingReferences: ["F1", "F2"],
    };
    const expanded = renderRunResult(
      { content: [], details: { ...details, results: [result] } },
      { expanded: true, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");

    expect(containingLine(expanded, "[F1]", "First issue")).toContain("BLOCKING");
    expect(containingLine(expanded, "[F2]", "Second issue")).toContain("non-blocking");
    expect(expanded).toContain("2 findings");

    const collapsed = renderRunResult(
      { content: [], details: { ...details, results: [result] } },
      { expanded: false, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");
    expect(collapsed).toContain("2 findings");
    expect(collapsed).not.toContain("[F1]");
  });

  it("hides invalid finding references in the expanded view", () => {
    const result: ReviewTaskResult = {
      ...completedResult(details.results[0]),
      findings: [finding("First issue", { blocksAcceptance: true }), finding("Second issue")],
      findingCounts: {
        total: 2,
        blocking: 1,
        nonBlocking: 1,
        byImpact: { low: 0, medium: 2, high: 0 },
      },
      summary: "Two findings.",
      findingReferences: ["X1", "X2"],
    };
    const expanded = renderRunResult(
      { content: [], details: { ...details, results: [result] } },
      { expanded: true, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");

    expect(expanded).toContain("First issue");
    expect(expanded).toContain("Second issue");
    expect(expanded).not.toContain("[X1]");
    expect(expanded).not.toContain("[X2]");
  });

  it("shows a failed task's actionable failure reason in the expanded view", () => {
    const failureReason = "Reviewer Session produced no current Target Evidence.";
    const failed = {
      status: "failed" as const,
      taskId: "state",
      mode: "state" as const,
      modelId: "provider/reviewer",
      requestedThinkingLevel: "max" as const,
      effectiveThinkingLevel: "max" as const,
      packetHash: "c".repeat(64),
      failureCode: "missing-structured-output" as const,
      failureReason,
      diagnostics: {
        lifecycleTrace: { entries: [], droppedCount: 0 },
        turns: 1,
        toolUses: 1,
      },
    } satisfies ReviewTaskResult;
    const expanded = renderRunResult(
      { content: [], details: { ...details, results: [failed] } },
      { expanded: true, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");

    expect(expanded).toContain("missing-structured-output");
    expect(expanded).toContain(failureReason);
  });

  it("matches open reconciliation links to the current finding F# reference in the TUI", () => {
    const result: ReviewTaskResult = {
      ...completedResult(details.results[0]),
      verdict: "issues",
      findingCounts: {
        total: 1,
        blocking: 1,
        nonBlocking: 0,
        byImpact: { low: 0, medium: 0, high: 1 },
      },
      summary: "Follow-up review.",
      findings: [finding("New regression", { blocksAcceptance: true })],
      ...followUpReconciliation(),
      findingReferences: ["F5"],
    };
    const output = renderRunResult(
      { content: [], details: { ...details, results: [result] } },
      { expanded: true, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");

    const openLine = containingLine(output, "F1", "Moved issue");
    expect(openLine).toContain("F1 → F5");
    expect(openLine).toContain("open");
    expect(openLine).not.toContain("current finding 1");
    expect(openLine).toContain("New regression");
    expect(containingLine(output, "[F5]", "New regression")).toContain("BLOCKING");
    expect(containingLine(output, "F4", "Unverified issue")).toContain("carried");
    expect(output).toContain("1 finding");
    expect(output).not.toContain("5 findings");
  });

  it("does not present state-only output as a changed-file review", () => {
    const output = renderRunResult(
      { content: [], details },
      { expanded: false, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");

    expect(output).toContain("state: PASS · provider/reviewer");
    expect(output).not.toContain("Frozen workspace");
    expect(output).toContain("frozen after state");
    expect(output).not.toContain("Filesystem changes");
    expect(output).not.toContain("+2 / -1");
  });

  it("shows predecessor reconciliation and obligations separately from current findings", () => {
    const followUpDetails: ReviewBatchDetails = {
      ...details,
      results: [
        {
          ...completedResult(details.results[0]),
          verdict: "incomplete",
          findingCounts: {
            total: 1,
            blocking: 0,
            nonBlocking: 1,
            byImpact: { low: 0, medium: 1, high: 0 },
          },
          summary: "Follow-up review.",
          findings: [finding("New regression")],
          ...followUpReconciliation(),
        },
      ],
    };
    const output = renderRunResult(
      { content: [], details: followUpDetails },
      { expanded: true, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");

    expect(output).toContain("1 finding");
    expect(output).not.toContain("5 findings");
    expect(output).toContain("Predecessor reconciliation");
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

    const collapsed = renderRunResult(
      { content: [], details: followUpDetails },
      { expanded: false, isPartial: false },
      theme,
    )
      .render(200)
      .join("\n");
    expect(collapsed).toContain("INCOMPLETE");
    expect(collapsed).toContain("1 finding");
    expect(collapsed).not.toContain("5 findings");
    expect(collapsed).not.toContain("Predecessor reconciliation");
    expect(collapsed).not.toContain("Moved issue");
  });
});
