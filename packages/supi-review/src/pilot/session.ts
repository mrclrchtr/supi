import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  REVIEW_PILOT_ENTRY_TYPE,
  REVIEW_PILOT_RECORD_VERSION,
  type ReviewPilotCompletionRecord,
  type ReviewPilotStartRecord,
} from "./records.ts";

/**
 * Session-bound persistence boundary for compact Review pilot observations.
 *
 * Every read and write re-reads the current owning session, so an unavailable or replaced
 * session is observed before any entry is appended.
 */
export interface ReviewPilotSession {
  /** Current owning session identity, or undefined when the session is unavailable. */
  sessionId(): string | undefined;
  /** Active branch entries of the owning session, or an empty list when unavailable. */
  branch(): readonly unknown[];
  /** Append one custom entry to the owning session; throws when the session is unavailable. */
  appendEntry(customType: string, data: unknown): void;
}

/** Persists the one completion observation belonging to a written start record. */
export interface ReviewPilotCommit {
  complete(record: ReviewPilotCompletionRecord): void;
}

/**
 * Bind a Pi extension session to the pilot record boundary. `current` is read on every operation
 * so a replaced or closed session is observed as a different or missing owner.
 */
export function createReviewPilotSession(
  pi: Pick<ExtensionAPI, "appendEntry">,
  current: () => Pick<ExtensionContext, "sessionManager"> | undefined,
): ReviewPilotSession {
  return {
    sessionId: () => readSessionId(current),
    branch: () => readBranch(current),
    appendEntry: (customType, data) => pi.appendEntry(customType, data),
  };
}

function readSessionId(
  current: () => Pick<ExtensionContext, "sessionManager"> | undefined,
): string | undefined {
  try {
    const id = current()?.sessionManager.getSessionId();
    return typeof id === "string" && id.length > 0 ? id : undefined;
  } catch {
    return undefined;
  }
}

function readBranch(
  current: () => Pick<ExtensionContext, "sessionManager"> | undefined,
): readonly unknown[] {
  try {
    return current()?.sessionManager.getBranch() ?? [];
  } catch {
    return [];
  }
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
  session: ReviewPilotSession,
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
