import {
  REVIEW_PILOT_FROZEN_ENTRY_TYPE,
  type ReviewPilotCompletionRecord,
  type ReviewPilotFrozenRecord,
  type ReviewPilotStartRecord,
} from "../pilot/records.ts";
import { parsePilotRecord, pilotEntryData } from "../pilot/report-records.ts";
import { secondOpinionPilotActive } from "../pilot-rollout.ts";
import { reviewBatchToolResult } from "../review-session-entry.ts";

type Evidence = ReviewPilotFrozenRecord["evidence"];

function validEvidence(value: Evidence | undefined): value is Evidence {
  const commit = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
  return (
    !!value &&
    typeof value.fromCommit === "string" &&
    commit.test(value.fromCommit) &&
    typeof value.toCommit === "string" &&
    commit.test(value.toCommit) &&
    typeof value.diffHash === "string" &&
    /^[a-f0-9]{64}$/.test(value.diffHash)
  );
}

function matches(left: Evidence, right: Evidence | undefined): boolean {
  return (
    left.fromCommit === right?.fromCommit &&
    left.toCommit === right.toCommit &&
    left.diffHash === right.diffHash
  );
}

/** Project collection proof without retaining findings, contents or other message data. */
export function collectedExecutionId(entry: unknown): string | undefined {
  const result = reviewBatchToolResult(entry);
  return result?.toolName === "agent_result" &&
    !result.isError &&
    result.details.complete === true &&
    typeof result.details.executionId === "string"
    ? result.details.executionId
    : undefined;
}

function observations(branch: readonly unknown[]) {
  const starts = new Map<string, ReviewPilotStartRecord>();
  const frozen = new Map<string, ReviewPilotFrozenRecord>();
  const completions = new Map<string, ReviewPilotCompletionRecord>();
  const ambiguous = new Set<string>();
  function remember<T extends { executionId: string }>(index: Map<string, T>, record: T) {
    if (index.has(record.executionId)) ambiguous.add(record.executionId);
    index.set(record.executionId, record);
  }
  for (const entry of branch) {
    const candidate = entry as {
      type?: string;
      customType?: string;
      data?: ReviewPilotFrozenRecord;
    };
    if (
      candidate?.type === "custom" &&
      candidate.customType === REVIEW_PILOT_FROZEN_ENTRY_TYPE &&
      candidate.data?.version === 1
    ) {
      remember(frozen, candidate.data);
      continue;
    }
    const record = parsePilotRecord(pilotEntryData(entry)?.data);
    if (!record) continue;
    if (record.kind === "review-start") remember(starts, record);
    else remember(completions, record);
  }
  return { starts, frozen, completions, ambiguous };
}

function sameParticipant(
  start: ReviewPilotStartRecord,
  completion: ReviewPilotCompletionRecord,
): boolean {
  return (
    start.sessionId === completion.sessionId &&
    start.projectKey === completion.projectKey &&
    start.role === completion.role &&
    start.startedAt === completion.startedAt &&
    start.delivery === completion.delivery &&
    start.slot === completion.slot &&
    start.requestedPrimaryExecutionId === completion.requestedPrimaryExecutionId
  );
}

function primaryEvidence(
  primary: ReviewPilotStartRecord,
  records: ReturnType<typeof observations>,
): Evidence | undefined {
  const id = primary.executionId;
  if (
    records.ambiguous.has(id) ||
    primary.role !== "primary" ||
    primary.slot !== undefined ||
    primary.requestedPrimaryExecutionId !== undefined ||
    primary.primaryExecutionId !== undefined ||
    !primary.tasks.some((task) => task.mode === "change")
  )
    return undefined;
  const completion = records.completions.get(id);
  const proof = records.frozen.get(id);
  const evidence = proof?.evidence ?? completion?.evidence;
  if (!validEvidence(evidence) || proof?.primaryExecutionId !== undefined) return undefined;
  if (
    completion &&
    (!sameParticipant(primary, completion) ||
      completion.primaryExecutionId !== undefined ||
      !matches(evidence, completion.evidence))
  )
    return undefined;
  return evidence;
}

function additionalParticipant(
  start: ReviewPilotStartRecord,
  completion: ReviewPilotCompletionRecord,
): boolean {
  return (
    completion.role === "additional" &&
    completion.linkStatus === "ok" &&
    completion.requestedPrimaryExecutionId === completion.primaryExecutionId &&
    (completion.slot === 1 || completion.slot === 2) &&
    start.tasks.length === 1 &&
    start.tasks[0]?.mode === "change"
  );
}

function memberPrimary(
  records: ReturnType<typeof observations>,
  completion: ReviewPilotCompletionRecord,
  ownerSessionId?: string,
): string | undefined {
  const id = completion.executionId;
  const start = records.starts.get(id);
  if (
    !start ||
    records.ambiguous.has(id) ||
    completion.status !== "completed" ||
    !sameParticipant(start, completion)
  )
    return undefined;
  const primaryId = completion.role === "primary" ? id : completion.primaryExecutionId;
  if (!primaryId || (id !== primaryId && !additionalParticipant(start, completion)))
    return undefined;
  const primary = records.starts.get(primaryId);
  if (
    !primary ||
    typeof primary.sessionId !== "string" ||
    !primary.sessionId ||
    primary.sessionId !== start.sessionId ||
    primary.projectKey !== start.projectKey ||
    (ownerSessionId !== undefined && primary.sessionId !== ownerSessionId)
  )
    return undefined;
  const evidence = primaryEvidence(primary, records);
  if (!evidence || !matches(evidence, completion.evidence)) return undefined;
  const proof = records.frozen.get(id);
  if (
    proof &&
    (!matches(evidence, proof.evidence) ||
      proof.primaryExecutionId !== completion.primaryExecutionId)
  )
    return undefined;

  return primaryId;
}

/** Resolve only proven comparison members on one ancestry, never by patch identity alone.
 * Siblings can be assessed while their primary is still running. */
export function comparisonMembers(
  branch: readonly unknown[],
  ownerSessionId?: string,
): Map<string, string> {
  const members = new Map<string, string>();
  if (!secondOpinionPilotActive) return members;
  const records = observations(branch);
  const collected = new Set(
    branch.map(
      (entry) =>
        collectedExecutionId(entry) ??
        (entry as { collectedExecutionId?: string })?.collectedExecutionId,
    ),
  );
  for (const [id, completion] of records.completions) {
    if (completion.delivery === "background" && !collected.has(id)) continue;
    const primaryId = memberPrimary(records, completion, ownerSessionId);
    if (primaryId) members.set(id, primaryId);
  }
  return members;
}
