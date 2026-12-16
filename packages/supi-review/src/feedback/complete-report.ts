import { isReviewPilotEntry } from "../pilot/report-records.ts";
import { reviewBatchToolResult } from "../tool/review-tool-result.ts";
import { type FindingReference, findingReferenceKey } from "./records.ts";

interface ReviewReportEntry {
  readonly toolName: "review_run" | "agent_result";
  readonly executionId: string;
  readonly results: readonly unknown[];
  readonly complete: unknown;
}

/** Findings of one complete Review report on the owning session branch. */
export interface CompleteReviewReport {
  readonly executionId: string;
  /** Original findings of completed tasks in report order. */
  readonly findings: readonly FindingReference[];
  readonly findingKeys: ReadonlySet<string>;
  /** Finding keys of other complete Reviews on the same branch, for foreign-reference checks. */
  readonly otherFindingKeys: ReadonlySet<string>;
}

/** Whether the branch makes a complete report available for the referenced Review. */
export type ReviewReportResolution =
  | { kind: "complete"; report: CompleteReviewReport }
  | { kind: "incomplete" }
  | { kind: "missing" }
  | { kind: "unowned" };

/** Whether the branch carries a valid pilot anchor of the referenced Review. */
export function branchHasReviewAnchor(branch: readonly unknown[], executionId: string): boolean {
  return branch.some((entry) => isReviewPilotEntry(entry, executionId));
}

interface CollectedReports {
  readonly complete: Map<string, CompleteReviewReport>;
  readonly incomplete: Set<string>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reportFindings(results: readonly unknown[]): FindingReference[] {
  const findings: FindingReference[] = [];
  for (const result of results) {
    if (!isObject(result) || typeof result.taskId !== "string") continue;
    if (result.status !== "completed" || !Array.isArray(result.findings)) continue;
    for (let findingPosition = 0; findingPosition < result.findings.length; findingPosition++) {
      findings.push({ taskId: result.taskId, findingPosition });
    }
  }
  return findings;
}

function reportEntry(entry: unknown): ReviewReportEntry | undefined {
  const result = reviewBatchToolResult(entry);
  if (!result || result.isError) return undefined;
  if (result.toolName !== "review_run" && result.toolName !== "agent_result") return undefined;
  const { executionId, complete, results } = result.details;
  if (typeof executionId !== "string" || executionId.length === 0) return undefined;
  return { toolName: result.toolName, executionId, results, complete };
}

function storeCompleteReport(state: CollectedReports, report: ReviewReportEntry): void {
  if (state.complete.has(report.executionId)) return;
  const findings = reportFindings(report.results);
  state.complete.set(report.executionId, {
    executionId: report.executionId,
    findings,
    findingKeys: new Set(findings.map(findingReferenceKey)),
    otherFindingKeys: new Set(),
  });
}

function collectReports(branch: readonly unknown[]): CollectedReports {
  const state: CollectedReports = { complete: new Map(), incomplete: new Set() };
  for (const entry of branch) {
    const report = reportEntry(entry);
    if (!report) continue;
    if (report.toolName === "review_run" || report.complete === true) {
      storeCompleteReport(state, report);
    } else {
      state.incomplete.add(report.executionId);
    }
  }
  return state;
}

function foreignFindingKeys(state: CollectedReports, executionId: string): Set<string> {
  const keys = new Set<string>();
  for (const [id, report] of state.complete) {
    if (id === executionId) continue;
    for (const key of report.findingKeys) keys.add(key);
  }
  return keys;
}

/**
 * Resolve the complete available report for one Review from the owning session branch. Only a
 * Foreground report or a complete collected Background report counts on a branch that also
 * carries the Review's pilot anchor; a partial collection or an uncollected Background Review
 * leaves no complete report, and a complete report without the anchor is unowned.
 */
export function resolveReviewReport(
  branch: readonly unknown[],
  executionId: string,
): ReviewReportResolution {
  const state = collectReports(branch);
  const report = state.complete.get(executionId);
  if (!report)
    return state.incomplete.has(executionId) ? { kind: "incomplete" } : { kind: "missing" };
  if (!branchHasReviewAnchor(branch, executionId)) return { kind: "unowned" };
  return {
    kind: "complete",
    report: { ...report, otherFindingKeys: foreignFindingKeys(state, executionId) },
  };
}
