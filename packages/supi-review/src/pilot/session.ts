import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { secondOpinionPilotActive } from "../pilot-rollout.ts";
import type { PiSessionBoundary } from "../session-boundary.ts";
import type { ReviewPilotInput, ReviewPilotOptions } from "./measure.ts";
import {
  type PilotLinkStatus,
  REVIEW_PILOT_ENTRY_TYPE,
  REVIEW_PILOT_FROZEN_ENTRY_TYPE,
  REVIEW_PILOT_RECORD_VERSION,
  type ReviewPilotCompletionRecord,
  type ReviewPilotFrozenRecord,
  type ReviewPilotStartRecord,
} from "./records.ts";
import { parsePilotRecord, pilotEntryData } from "./report-records.ts";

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
  if (!secondOpinionPilotActive) return undefined;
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

/** Frozen observations are not additional starts and must not enter the report denominator. */
function frozenEvidence(branch: readonly unknown[], executionId: string): Evidence | undefined {
  const matches = branch.flatMap((entry) => {
    const candidate = entry as {
      type?: unknown;
      customType?: unknown;
      data?: Partial<ReviewPilotFrozenRecord>;
    };
    return candidate?.type === "custom" &&
      candidate.customType === REVIEW_PILOT_FROZEN_ENTRY_TYPE &&
      candidate.data?.version === REVIEW_PILOT_RECORD_VERSION &&
      candidate.data.executionId === executionId
      ? [candidate.data.evidence]
      : [];
  });
  return matches.length === 1 ? matches[0] : undefined;
}

/** Owns the frozen evidence and completion belonging to a written start. */
export interface ReviewPilotCommit {
  checkPrimary(from?: string, to?: string): PilotLinkStatus;
  freeze(evidence: Evidence): PilotLinkStatus;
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

/** A repeated diff is never an anchor. Require exactly one eligible start on this branch. */
function checkPrimary(
  branch: readonly unknown[],
  extra: ReviewPilotStartRecord,
  target: { fromCommit?: string; toCommit?: string; diffHash?: string },
): PilotLinkStatus {
  if (!extra.requestedPrimaryExecutionId) return "ineligible";
  const starts = branch.flatMap((entry) => {
    const record = parsePilotRecord(pilotEntryData(entry)?.data);
    return record?.kind === "review-start" &&
      record.executionId === extra.requestedPrimaryExecutionId
      ? [record]
      : [];
  });
  const [primary] = starts;
  const evidence = primary && frozenEvidence(branch, primary.executionId);
  if (
    starts.length !== 1 ||
    primary?.role !== "primary" ||
    primary.slot !== undefined ||
    primary.requestedPrimaryExecutionId !== undefined ||
    primary.primaryExecutionId !== undefined ||
    primary.sessionId !== extra.sessionId ||
    primary.projectKey !== extra.projectKey ||
    !primary.tasks.some((task) => task.mode === "change") ||
    !evidence
  )
    return "ineligible";
  return evidence.fromCommit === target.fromCommit &&
    evidence.toCommit === target.toCommit &&
    (target.diffHash === undefined || evidence.diffHash === target.diffHash)
    ? "ok"
    : "mismatch";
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
    if (!session.branch().some((entry) => isCurrentBranchStartRecord(entry, record.executionId))) {
      return undefined;
    }
    let settled = false;
    return {
      checkPrimary: (from, to) => {
        try {
          return checkPrimary(session.branch(), record, {
            fromCommit: from?.toLowerCase(),
            toCommit: to?.toLowerCase(),
          });
        } catch {
          return "unavailable";
        }
      },
      freeze: (evidence) => {
        try {
          const branch = session.branch();
          if (
            session.sessionId() !== ownerSessionId ||
            !branch.some((entry) => isCurrentBranchStartRecord(entry, record.executionId))
          )
            return "unavailable";
          const primaryExecutionId = record.requestedPrimaryExecutionId;
          if (primaryExecutionId === null) return "ineligible";
          if (primaryExecutionId !== undefined) {
            const status = checkPrimary(branch, record, evidence);
            if (status !== "ok") return status;
          }
          session.appendEntry(REVIEW_PILOT_FROZEN_ENTRY_TYPE, {
            version: record.version,
            executionId: record.executionId,
            evidence,
            primaryExecutionId,
          } satisfies ReviewPilotFrozenRecord);
          return frozenEvidence(session.branch(), record.executionId) ? "ok" : "unavailable";
        } catch {
          return "unavailable";
        }
      },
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
