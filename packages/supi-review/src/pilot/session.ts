import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { type ReviewEntry, readReviewEntry } from "../comparison/entries.ts";
import { checkComparisonLink } from "../comparison/members.ts";
import type { PiSessionBoundary } from "../session-boundary.ts";
import type { ReviewPilotInput, ReviewPilotOptions } from "./measure.ts";
import {
  type PilotLinkStatus,
  REVIEW_PILOT_ENTRY_TYPE,
  REVIEW_PILOT_FROZEN_ENTRY_TYPE,
  type ReviewPilotCompletionRecord,
  type ReviewPilotFrozenRecord,
  type ReviewPilotStartRecord,
} from "./records.ts";

/** Opaque local project grouping key derived from the checkout working directory. */
export function localProjectKey(cwd: string): string {
  return createHash("sha256").update(resolve(cwd)).digest("hex").slice(0, 16);
}

/** Whether the live setting permits measurement writes now; a failing check fails closed. */
export function pilotAvailable(options: ReviewPilotOptions): boolean {
  try {
    return options.available?.() ?? true;
  } catch {
    return false;
  }
}

function primaryWorkload(input: ReviewPilotInput): ReviewPilotStartRecord["workload"] {
  if (input.continuation)
    return [...input.continuation.tasks.values()].some((task) => task.verification)
      ? "verification"
      : "follow-up";
  if (!input.review.tasks.some((task) => task.mode === "change")) return "state-only";
  return input.target?.committed ? "committed-change" : "working-tree";
}

/** Bind a comparison participant to the owning session without copying arbitrary link text. */
export function pilotParticipant(options: ReviewPilotOptions, input: ReviewPilotInput) {
  const sessionId = options.session.sessionId();
  if (!input.secondOpinion)
    return {
      sessionId,
      role: "primary" as const,
      workload: primaryWorkload(input),
      selectedSlots: options.selectedSlots,
    };
  const { slot, primaryExecutionId } = input.secondOpinion;
  // Only persist the UUID format issued by the pilot, never arbitrary caller text.
  const requestedPrimaryExecutionId =
    primaryExecutionId === undefined ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(primaryExecutionId)
      ? primaryExecutionId
      : null;
  return { sessionId, role: "additional" as const, slot, requestedPrimaryExecutionId };
}

type Evidence = ReviewPilotFrozenRecord["evidence"];

/** Count the saved entries of one kind for a Review on the active branch. */
function savedCount(
  session: PiSessionBoundary,
  kind: Extract<ReviewEntry["kind"], "start" | "frozen">,
  executionId: string,
): number {
  return session.branch().filter((entry) => {
    const saved = readReviewEntry(entry);
    return saved?.kind === kind && saved.record.executionId === executionId;
  }).length;
}

/** Owns the frozen evidence and completion belonging to a written start. */
export interface ReviewPilotCommit {
  checkPrimary(from?: string, to?: string): PilotLinkStatus;
  freeze(evidence: Evidence): PilotLinkStatus;
  complete(record: ReviewPilotCompletionRecord): void;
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
    if (!ownerSessionId || (record.role && record.sessionId !== ownerSessionId)) return undefined;
    session.appendEntry(REVIEW_PILOT_ENTRY_TYPE, record);
    const started = () => savedCount(session, "start", record.executionId) > 0;
    if (!started()) return undefined;
    let settled = false;
    return {
      checkPrimary: (from, to) => {
        try {
          return checkComparisonLink(session.branch(), record, {
            fromCommit: from?.toLowerCase(),
            toCommit: to?.toLowerCase(),
          });
        } catch {
          return "unavailable";
        }
      },
      freeze: (evidence) => {
        try {
          if (session.sessionId() !== ownerSessionId || !started()) return "unavailable";
          const primaryExecutionId = record.requestedPrimaryExecutionId;
          if (primaryExecutionId === null) return "ineligible";
          if (primaryExecutionId !== undefined) {
            const status = checkComparisonLink(session.branch(), record, evidence);
            if (status !== "ok") return status;
          }
          session.appendEntry(REVIEW_PILOT_FROZEN_ENTRY_TYPE, {
            version: record.version,
            executionId: record.executionId,
            evidence,
            primaryExecutionId,
          } satisfies ReviewPilotFrozenRecord);
          return savedCount(session, "frozen", record.executionId) === 1 ? "ok" : "unavailable";
        } catch {
          return "unavailable";
        }
      },
      complete: (completion) => {
        if (settled || completion.executionId !== record.executionId) return;
        settled = true;
        try {
          if (session.sessionId() !== ownerSessionId || !started()) return;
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
