import type { PiSessionBoundary } from "../session-boundary.ts";
import {
  REVIEW_PILOT_ENTRY_TYPE,
  REVIEW_PILOT_RECORD_VERSION,
  type ReviewPilotCompletionRecord,
  type ReviewPilotStartRecord,
} from "./records.ts";

/** Persists the one completion observation belonging to a written start record. */
export interface ReviewPilotCommit {
  complete(record: ReviewPilotCompletionRecord): void;
}

function isCurrentBranchStartRecord(entry: unknown, executionId: string): boolean {
  if (typeof entry !== "object" || entry === null) return false;
  const candidate = entry as { type?: unknown; customType?: unknown; data?: unknown };
  if (
    candidate.type !== "custom" ||
    candidate.customType !== REVIEW_PILOT_ENTRY_TYPE ||
    typeof candidate.data !== "object" ||
    candidate.data === null
  ) {
    return false;
  }
  const data = candidate.data as {
    version?: unknown;
    kind?: unknown;
    executionId?: unknown;
  };
  return (
    data.version === REVIEW_PILOT_RECORD_VERSION &&
    data.kind === "review-start" &&
    data.executionId === executionId
  );
}

/**
 * Write one start observation in the owning session and return its completion handle. Ownership
 * or persistence failures return undefined and never throw into the Review workflow.
 */
export function startReviewPilotRecord(
  session: PiSessionBoundary,
  record: ReviewPilotStartRecord,
): ReviewPilotCommit | undefined {
  try {
    const ownerSessionId = session.sessionId();
    if (!ownerSessionId) return undefined;
    session.appendEntry(REVIEW_PILOT_ENTRY_TYPE, record);
    if (!session.branch().some((entry) => isCurrentBranchStartRecord(entry, record.executionId))) {
      return undefined;
    }
    let settled = false;
    return {
      complete: (completion) => {
        if (settled || completion.executionId !== record.executionId) return;
        settled = true;
        try {
          if (session.sessionId() !== ownerSessionId) return;
          if (
            !session.branch().some((entry) => isCurrentBranchStartRecord(entry, record.executionId))
          ) {
            return;
          }
          session.appendEntry(REVIEW_PILOT_ENTRY_TYPE, completion);
        } catch {
          // Persistence failures leave the start as a visible gap and never affect the Review.
        }
      },
    };
  } catch {
    return undefined;
  }
}
