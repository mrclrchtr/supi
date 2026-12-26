/** Shared structural parsing of Review batch tool results stored in session branches. */

/** Review batch details before caller-specific policy checks. */
export interface ReviewBatchResultDetails {
  readonly kind: "review-batch";
  readonly results: readonly unknown[];
  readonly executionId?: unknown;
  readonly followUpId?: unknown;
  readonly complete?: unknown;
  readonly terminalFailure?: unknown;
  readonly batchId?: unknown;
}

/** One saved tool-result message entry that carries Review batch details. */
export interface ReviewToolResult {
  readonly toolName: string;
  readonly details: ReviewBatchResultDetails;
  readonly isError: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Structurally match Review batch details; field and completeness policies stay with callers. */
export function isReviewBatchResultDetails(value: unknown): value is ReviewBatchResultDetails {
  return isObject(value) && value.kind === "review-batch" && Array.isArray(value.results);
}

/** Parse one saved message entry as a tool result carrying Review batch details. */
export function reviewBatchToolResult(entry: unknown): ReviewToolResult | undefined {
  if (!isObject(entry) || entry.type !== "message") return undefined;
  const message = entry.message;
  if (!isObject(message) || message.role !== "toolResult") return undefined;
  if (typeof message.toolName !== "string") return undefined;
  if (!isReviewBatchResultDetails(message.details)) return undefined;
  return {
    toolName: message.toolName,
    details: message.details,
    isError: message.isError === true,
  };
}
