import { carriesOnEscalation } from "../../assessment.ts";
import type { ReviewBatchDetails, ReviewTaskResult } from "../../types.ts";

import { requiresFullReview } from "./checkpoint-carry.ts";

type CompletedTask = Extract<ReviewTaskResult, { status: "completed" }>;

/** Keep every task's decision above the spill boundary, even for multiline reviewer text. */
function singleLine(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function preview(value: string): string {
  const line = singleLine(value);
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}

/** Receipt of collection, not a property of the assessment or its checkpoint. */
export function deliveryLabel(details: ReviewBatchDetails, taskId: string): string {
  const delivery = details.delivery?.find((entry) => entry.taskId === taskId);
  return delivery ? ` · delivery: ${delivery.status}` : "";
}

function priorityFindings(result: CompletedTask): string[] {
  const linked = new Set<number>();
  for (const row of result.reconciliation ?? []) {
    if (row.disposition === "open" && row.currentFinding !== undefined)
      linked.add(row.currentFinding);
  }
  const priorities = result.findings.filter(
    (finding, i) => finding.blocksAcceptance || !linked.has(i + 1),
  );
  priorities.sort((a, b) => Number(b.blocksAcceptance) - Number(a.blocksAcceptance));
  const lines = priorities
    .slice(0, 3)
    .map(
      (finding) => `${finding.blocksAcceptance ? "Blocking" : "New"}: ${preview(finding.title)}`,
    );
  if (priorities.length > 3) lines.push(`+${priorities.length - 3} more blocking or new findings`);
  return lines;
}

/** An unbounded verification cannot discharge earlier blockers, even if a local fix was seen. */
function escalationHighlights(result: CompletedTask): string[] {
  if (!requiresFullReview(result)) return [];
  const prior = (result.reconciliation ?? []).filter(
    (row) => row.finding.blocksAcceptance && carriesOnEscalation(row),
  );
  const lines = ["Full review required before further verification."];
  for (const row of prior.slice(0, 3)) {
    lines.push(`Reassess prior blocker ${row.reference}: ${preview(row.finding.title)}`);
  }
  if (prior.length > 3) lines.push(`+${prior.length - 3} more prior blockers to reassess`);
  return lines;
}

/** Show blockers and new findings before reconciliation without renumbering the evidence. */
export function assessmentHighlights(result: CompletedTask, listPriority = true): string[] {
  const lines: string[] = [];
  const partial = result.assessment === "verification";
  const open = result.reconciliation?.filter((entry) => entry.disposition === "open") ?? [];
  const carried = result.obligations?.length ?? 0;
  const accepted = partial ? result.accepted.length : 0;
  const counts = [
    result.findingCounts.blocking && `${result.findingCounts.blocking} blocking`,
    open.length && `${open.length} open`,
    carried && `${carried} unverified`,
    accepted && `${accepted} accepted (not fixed)`,
    result.reopened?.length && `${result.reopened.length} reopened`,
  ].filter(Boolean);
  if (counts.length) lines.push(counts.join(" · "));
  if (!partial) return lines;
  if (listPriority) lines.push(...priorityFindings(result));
  lines.push(...escalationHighlights(result));
  const scope = result.coverage;
  if (scope.status !== "complete") {
    const format = scope.status === "unbounded" ? singleLine : preview;
    lines.push(`${scope.status}: ${format(scope.reason)}`);
  }
  lines.push(`Checked: ${preview(scope.checked)} · Excluded: ${preview(scope.excluded)}`);
  return lines;
}

function appendFullScope(
  lines: string[],
  scope: Extract<CompletedTask, { assessment: "verification" }>["coverage"],
) {
  if (preview(scope.checked) !== scope.checked) lines.push(`Checked: ${scope.checked}`);
  if (preview(scope.excluded) !== scope.excluded) lines.push(`Excluded: ${scope.excluded}`);
  if (scope.status === "incomplete" && preview(scope.reason) !== scope.reason) {
    lines.push(`${scope.status}: ${scope.reason}`);
  }
}

/** Expanded history includes older acceptances and reopenings, never authorization quotes. */
export function assessmentDetails(
  result: CompletedTask,
  view: "full" | "index" = "full",
): string[] {
  const lines: string[] = [];
  if (result.assessment === "verification") {
    if (view === "full") appendFullScope(lines, result.coverage);
    for (const entry of result.accepted) {
      if (result.reconciliation.some((row) => row.reference === entry.reference)) continue;
      lines.push(
        `${entry.reference} · accepted limitation: ${entry.finding.title}${view === "full" ? ` — ${entry.explanation}` : ""}`,
      );
    }
  }
  for (const entry of result.reopened ?? []) {
    lines.push(
      `${entry.reference} reopened → current finding ${entry.currentFinding}${view === "full" ? `: ${entry.newEvidence}` : ""}`,
    );
  }
  return lines;
}

function indexedCounts(result: CompletedTask): string {
  const incomplete =
    result.criteriaCoverage.status === "incomplete" ? " · incomplete coverage" : "";
  return `${result.findings.length} findings${incomplete}`;
}

/** Keep the bounded decisions ahead of unbounded scope paths, criteria and task bodies. */
export function assessmentOverview(
  details: ReviewBatchDetails,
  view: "full" | "index" = "full",
): string[] {
  const lines: string[] = [];
  for (const result of details.results) {
    const decision =
      result.status !== "completed"
        ? result.status
        : result.assessment === "verification"
          ? `Partial verification: ${result.outcome}`
          : `Verdict: ${result.verdict.toUpperCase()}`;
    lines.push(`- ${result.taskId}${deliveryLabel(details, result.taskId)} · ${decision}`);
    if (result.status === "completed") {
      if (view === "index") lines.push(`  ${indexedCounts(result)}`);
      for (const fact of assessmentHighlights(result, view === "full")) lines.push(`  ${fact}`);
    }
  }
  return lines;
}
