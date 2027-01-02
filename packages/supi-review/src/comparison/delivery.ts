import { findingReferenceKey } from "../feedback/records.ts";
import { isFindingReference } from "../reconciliation-types.ts";
import { reviewBatchToolResult } from "../review-session-entry.ts";
import type { ReusedAssessment } from "../types.ts";

/** One measured tool delivery, before checking completeness. */
export interface ReviewReportEntry {
  readonly toolName: "review_run" | "agent_result";
  readonly executionId: string;
  readonly results: readonly unknown[];
  readonly complete: unknown;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** First complete deliveries are authoritative, including when a batch is collected again. */
export function reportEntry(entry: unknown): ReviewReportEntry | undefined {
  const result = reviewBatchToolResult(entry);
  if (!result || result.isError) return undefined;
  if (result.toolName !== "review_run" && result.toolName !== "agent_result") return undefined;
  const { executionId, complete, results } = result.details;
  if (typeof executionId !== "string" || executionId.length === 0) return undefined;
  return { toolName: result.toolName, executionId, results, complete };
}

/** Read only positions with complete provenance on non-blocking verification findings. */
export function savedAssessments(result: unknown): ReusedAssessment[] {
  const positions: ReusedAssessment[] = [];
  if (
    !isObject(result) ||
    result.status !== "completed" ||
    result.assessment !== "verification" ||
    !Array.isArray(result.findings) ||
    !Array.isArray(result.reusedAssessments)
  )
    return positions;
  for (const item of result.reusedAssessments) {
    if (
      !isObject(item) ||
      typeof item.findingPosition !== "number" ||
      !Number.isSafeInteger(item.findingPosition) ||
      typeof item.sourceExecutionId !== "string" ||
      !item.sourceExecutionId ||
      typeof item.sourcePosition !== "number" ||
      !Number.isSafeInteger(item.sourcePosition) ||
      item.sourcePosition < 0 ||
      typeof item.sourceReference !== "string" ||
      !isFindingReference(item.sourceReference)
    )
      continue;
    const finding = result.findings[item.findingPosition];
    if (isObject(finding) && finding.blocksAcceptance === false)
      positions.push({
        findingPosition: item.findingPosition,
        sourceExecutionId: item.sourceExecutionId,
        sourceReference: item.sourceReference,
        sourcePosition: item.sourcePosition,
      });
  }
  return positions;
}

/** Positions recorded at delivery, independent of later feedback corrections. */
export function reusedKeys(report: ReviewReportEntry) {
  const reusedFindingKeys = new Set<string>();
  for (const result of report.results) {
    if (!isObject(result) || typeof result.taskId !== "string") continue;
    for (const { findingPosition } of savedAssessments(result))
      reusedFindingKeys.add(findingReferenceKey({ taskId: result.taskId, findingPosition }));
  }
  return reusedFindingKeys;
}
