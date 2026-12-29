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

interface Highlight {
  kind: "blocker" | "attention" | "information";
  text: string;
}

function priorityFindings(result: CompletedTask): Highlight[] {
  const linked = new Set<number>();
  for (const row of result.reconciliation ?? []) {
    if (row.disposition === "open" && row.currentFinding !== undefined)
      linked.add(row.currentFinding);
  }
  const priorities = result.findings.filter(
    (finding, i) => finding.blocksAcceptance || !linked.has(i + 1),
  );
  priorities.sort((a, b) => Number(b.blocksAcceptance) - Number(a.blocksAcceptance));
  const lines = priorities.slice(0, 3).map<Highlight>((finding) => ({
    kind: finding.blocksAcceptance ? "blocker" : "information",
    text: `${finding.blocksAcceptance ? "Blocking" : "New"}: ${preview(finding.title)}`,
  }));
  if (priorities.length > 3)
    lines.push({
      kind: priorities[3]?.blocksAcceptance ? "blocker" : "information",
      text: `+${priorities.length - 3} more blocking or new findings`,
    });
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

/** Keep the same counts and prioritized findings in the report and terminal. */
export function assessmentSummary(result: CompletedTask, listPriority = true) {
  const counts: Highlight[] = [];
  const blocking = result.findingCounts.blocking;
  const open = result.reconciliation?.filter((entry) => entry.disposition === "open").length;
  const carried = result.obligations?.length;
  const accepted = result.assessment === "verification" && result.accepted.length;
  const reopened = result.reopened?.length;
  if (blocking) counts.push({ kind: "blocker", text: `${blocking} blocking` });
  if (open) counts.push({ kind: "attention", text: `${open} open` });
  if (carried) counts.push({ kind: "attention", text: `${carried} unverified` });
  if (accepted) counts.push({ kind: "information", text: `${accepted} accepted (not fixed)` });
  if (reopened) counts.push({ kind: "attention", text: `${reopened} reopened` });
  const partial = result.assessment === "verification";
  return {
    counts,
    findings: partial && listPriority ? priorityFindings(result) : [],
    escalation: partial ? escalationHighlights(result) : [],
  };
}

/** Show blockers and new findings before reconciliation without renumbering the evidence. */
function assessmentHighlights(result: CompletedTask, listPriority = true): string[] {
  const { counts, findings, escalation } = assessmentSummary(result, listPriority);
  const lines: string[] = [];
  if (counts.length) lines.push(counts.map((item) => item.text).join(" · "));
  if (result.assessment !== "verification") return lines;
  lines.push(...findings.map((item) => item.text), ...escalation);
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

/** Count physical lines, including embedded newlines in reviewer-supplied text. */
export function lineCount(lines: string[]): number {
  return lines.reduce((count, line) => count + line.split("\n").length, 0);
}

/** Preview Standards advice without turning summary text into indexed findings. */
export function appendAssessmentDetails(
  lines: string[],
  overview: string[],
  result: CompletedTask,
  profile: string | undefined,
): void {
  if (result.assessment === "verification") appendFullScope(lines, result.coverage);
  lines.push(...assessmentHistory(result), "");
  overview.push(...assessmentHistory(result, "index"));
  if (result.mode === "change" && profile === "standards") {
    const range = `offset=${lineCount(lines) + 1} limit=${lineCount([result.summary])}`;
    overview.push(`Summary: ${preview(result.summary)} · ${range}`);
  }
  lines.push(result.summary);
}

/** Acceptance and reopening history independent of the report's scope previews. */
export function assessmentHistory(
  result: CompletedTask,
  view: "full" | "index" = "full",
): string[] {
  const lines: string[] = [];
  if (result.assessment === "verification") {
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
