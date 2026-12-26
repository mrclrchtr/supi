import type { Theme } from "@earendil-works/pi-coding-agent";
import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import { assessmentSummary } from "../tool/review_run/assessment-format.ts";
import type { ReviewTaskResult, TaskVerdict } from "../types.ts";

/** Colored verdict label that distinguishes acceptance with advisory findings. */
function formatVerdictBadge(verdict: TaskVerdict, theme: Theme): string {
  if (verdict === "pass") return theme.fg("success", theme.bold("PASS"));
  if (verdict === "pass_with_findings") {
    return theme.fg("warning", theme.bold("PASS WITH FINDINGS"));
  }
  if (verdict === "incomplete") return theme.fg("warning", theme.bold("INCOMPLETE"));
  return theme.fg("error", theme.bold("ISSUES"));
}

/** Partial assessments have no verdict and must never render as a full pass. */
export function formatAssessmentBadge(
  result: Extract<ReviewTaskResult, { status: "completed" }>,
  theme: Theme,
): string {
  if (result.assessment !== "verification") return formatVerdictBadge(result.verdict, theme);
  switch (result.outcome) {
    case "verified":
      return theme.fg("accent", "Partial · Verified");
    case "issues":
      return theme.fg("error", "Partial · Issues");
    case "incomplete":
      return theme.fg("warning", "Partial · Incomplete");
    case "full_review_required":
      return theme.fg("warning", "Partial · Full review required");
  }
}

function limitationPreview(label: string, reason: string): string {
  const text = `${label}: ${reason.replace(/\s+/gu, " ").trim()}`;
  // truncateToWidth embeds ANSI resets that cancel the surrounding warning and row background.
  const width = 76;
  return visibleWidth(text) <= width ? text : `${sliceByColumn(text, 0, width - 1)}…`;
}

/** Shorten limitation reasons only in collapsed rows. The model report has its own previews. */
export function assessmentLines(
  result: Extract<ReviewTaskResult, { status: "completed" }>,
  theme: Theme,
  expanded: boolean,
): string[] {
  const { counts, findings, escalation } = assessmentSummary(result);
  const tones = { blocker: "error", attention: "warning", information: "muted" } as const;
  const color = ({ kind, text }: (typeof counts)[number]) => theme.fg(tones[kind], text);
  const lines = counts.length ? [counts.map(color).join(" · ")] : [];
  if (result.assessment !== "verification") return lines;
  lines.push(...findings.map(color), ...escalation.map((line) => theme.fg("warning", line)));
  const scope = result.coverage;
  if (scope.status !== "complete") {
    lines.push(
      theme.fg(
        "warning",
        expanded
          ? `${scope.status}: ${scope.reason}`
          : limitationPreview(scope.status, scope.reason),
      ),
    );
  }
  if (!expanded && result.criteriaCoverage.status === "incomplete") {
    lines.push(
      theme.fg(
        "warning",
        limitationPreview(
          "Criteria coverage incomplete",
          result.criteriaCoverage.reason ?? "unspecified",
        ),
      ),
    );
  }
  return lines;
}
