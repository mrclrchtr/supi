/** Transcript renderers for the review_feedback tool. */

import type { Theme } from "@earendil-works/pi-coding-agent";
import { Container, Spacer, Text } from "@earendil-works/pi-tui";
import { type DuplicateTarget, findingLabel, referenceList } from "../../feedback/records.ts";
import { renderError, renderPartial, renderReviewToolCall } from "../../tui/common.ts";
import type { ReviewFeedbackDetails } from "./result.ts";
import { REVIEW_FEEDBACK_TOOL_NAME } from "./spec.ts";

function assessmentCount(value: unknown): number | undefined {
  return Array.isArray(value) ? value.length : undefined;
}

export function renderFeedbackCall(args: unknown, theme: Theme): Text {
  const params = typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {};
  const executionId =
    typeof params.executionId === "string" && params.executionId ? params.executionId : undefined;
  const count = assessmentCount(params.assessments);
  const detail = count === undefined ? undefined : `${count} assessment${count === 1 ? "" : "s"}`;
  return renderReviewToolCall(
    REVIEW_FEEDBACK_TOOL_NAME,
    executionId ?? "Finding Assessments",
    theme,
    detail,
  );
}

function summaryLine(details: ReviewFeedbackDetails, theme: Theme): string {
  if (details.outcome === "unavailable") {
    return theme.fg(
      "error",
      `Review feedback unavailable for Review ${details.executionId} · ${details.unavailableReason ?? "unavailable"}`,
    );
  }
  const recorded = details.recorded?.length ?? 0;
  const rejected = details.rejected?.length ?? 0;
  const missing = details.missing?.length ?? 0;
  const parts = [
    `Recorded ${recorded} Finding Assessment${recorded === 1 ? "" : "s"} for Review ${details.executionId}`,
  ];
  if (rejected > 0) parts.push(`rejected ${rejected}`);
  if (missing > 0) parts.push(`missing ${missing}`);
  return theme.fg(details.outcome === "recorded" ? "success" : "warning", parts.join(" · "));
}

function duplicateLabel(target: DuplicateTarget | undefined, source: string) {
  if (!target) return "";
  const prefix =
    target.executionId && target.executionId !== source ? `${target.executionId}:` : "";
  return `, duplicate of ${prefix}${findingLabel(target)}`;
}

function buildExpanded(details: ReviewFeedbackDetails, theme: Theme): Container {
  const container = new Container();
  container.addChild(new Text(summaryLine(details, theme), 0, 0));
  const recorded = details.recorded ?? [];
  if (recorded.length > 0) {
    container.addChild(new Spacer(1));
    for (const assessment of recorded) {
      const duplicate = duplicateLabel(assessment.duplicateOf, details.executionId);
      container.addChild(
        new Text(
          theme.fg(
            "dim",
            `  ${findingLabel(assessment)}: ${assessment.correctness}, ${assessment.relevance}${duplicate}`,
          ),
          0,
          0,
        ),
      );
    }
  }
  const rejected = details.rejected ?? [];
  for (const rejection of rejected) {
    container.addChild(
      new Text(
        theme.fg(
          "warning",
          `  rejected ${findingLabel(rejection)}: ${rejection.field} ${rejection.reason}`,
        ),
        0,
        0,
      ),
    );
  }
  const missing = details.missing ?? [];
  if (missing.length > 0) {
    container.addChild(new Text(theme.fg("warning", `  missing ${referenceList(missing)}`), 0, 0));
  }
  if (details.unavailableReason && details.outcome !== "unavailable") {
    container.addChild(
      new Text(theme.fg("error", `  unavailable: ${details.unavailableReason}`), 0, 0),
    );
  }
  return container;
}

export function renderFeedbackResult(
  result: { content?: unknown; details?: unknown },
  options: { expanded: boolean; isPartial: boolean },
  theme: Theme,
  _context: { isError: boolean } = { isError: false },
) {
  if (options.isPartial) return renderPartial("Recording Finding Assessments…", theme);
  const details = result.details as ReviewFeedbackDetails | undefined;
  if (details?.kind !== "review-feedback") {
    return renderError(`${REVIEW_FEEDBACK_TOOL_NAME} failed`, theme);
  }
  return options.expanded
    ? buildExpanded(details, theme)
    : new Text(summaryLine(details, theme), 0, 0);
}
