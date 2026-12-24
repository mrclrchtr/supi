import {
  REVIEW_PILOT_FROZEN_ENTRY_TYPE,
  type ReviewPilotCompletionRecord,
  type ReviewPilotFrozenRecord,
  type ReviewPilotStartRecord,
} from "../pilot/records.ts";
import { parsePilotRecord, pilotEntryData } from "../pilot/report-records.ts";
import { secondOpinionPilotActive } from "../pilot-rollout.ts";
import { reviewBatchToolResult } from "../review-session-entry.ts";
import type { ReviewFeedbackRecord } from "./records.ts";

type Evidence = ReviewPilotFrozenRecord["evidence"];

/** Validate canonical committed evidence before comparing or grouping observations. */
export function validEvidence(value: Evidence | undefined): value is Evidence {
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

/** Only a fresh primary change can anchor a comparison. Older records lack workload. */
export function eligiblePrimary(primary: ReviewPilotStartRecord) {
  return (
    primary.role === "primary" &&
    primary.slot === undefined &&
    primary.requestedPrimaryExecutionId === undefined &&
    primary.primaryExecutionId === undefined &&
    (primary.workload === undefined || primary.workload === "committed-change") &&
    primary.tasks.some((task) => task.mode === "change")
  );
}

function primaryEvidence(
  primary: ReviewPilotStartRecord,
  records: ReturnType<typeof observations>,
): Evidence | undefined {
  const id = primary.executionId;
  if (records.ambiguous.has(id) || !eligiblePrimary(primary)) return undefined;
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

/** Additional attempts have a single fresh change task and an explicit slot. */
export function eligibleAdditional(start: ReviewPilotStartRecord) {
  return (
    start.role === "additional" &&
    (start.slot === 1 || start.slot === 2) &&
    start.tasks.length === 1 &&
    start.tasks[0]?.mode === "change"
  );
}

/** Comparison identity never crosses session or project boundaries. */
export function sameOwner(primary: ReviewPilotStartRecord, start: ReviewPilotStartRecord) {
  return (
    typeof primary.sessionId === "string" &&
    !!primary.sessionId &&
    primary.sessionId === start.sessionId &&
    primary.projectKey === start.projectKey
  );
}

function validParticipant(start: ReviewPilotStartRecord, completion?: ReviewPilotCompletionRecord) {
  return (
    !completion ||
    (completion.status === "completed" &&
      sameParticipant(start, completion) &&
      (start.role === "primary" || completion.linkStatus === "ok"))
  );
}

function participantPrimary(start: ReviewPilotStartRecord, linked?: string) {
  if (start.role === "primary") return start.executionId;
  if (eligibleAdditional(start) && start.requestedPrimaryExecutionId === linked) return linked;
}

function memberPrimary(records: ReturnType<typeof observations>, start: ReviewPilotStartRecord) {
  const id = start.executionId;
  const completion = records.completions.get(id);
  const proof = records.frozen.get(id);
  if (records.ambiguous.has(id) || (!completion && !proof) || !validParticipant(start, completion))
    return;
  const linked = completion ? completion.primaryExecutionId : proof?.primaryExecutionId;
  const primaryId = participantPrimary(start, linked);
  if (!primaryId) return;
  const primary = records.starts.get(primaryId);
  if (!primary || !sameOwner(primary, start)) return;
  const evidence = primaryEvidence(primary, records);
  if (!evidence || (completion && !matches(evidence, completion.evidence))) return;
  if (proof && (!matches(evidence, proof.evidence) || proof.primaryExecutionId !== linked)) return;
  return primaryId;
}

/** Resolve only proven comparison members on one ancestry, never by patch identity alone.
 * Siblings can be assessed while their primary is still running. */
export function comparisonMembers(branch: readonly unknown[]) {
  const members = new Map<string, string>();
  const pending = new Map<string, string>();
  const owners = new Map<string, string>();
  if (!secondOpinionPilotActive) return { members, pending, owners };
  const records = observations(branch);
  const collected = new Set(
    branch.map(
      (entry) =>
        collectedExecutionId(entry) ??
        (entry as { collectedExecutionId?: string })?.collectedExecutionId,
    ),
  );
  for (const [id, start] of records.starts) {
    const primaryId = memberPrimary(records, start);
    if (!primaryId || !start.sessionId) continue;
    owners.set(id, start.sessionId);
    if (start.delivery === "background" && !collected.has(id)) pending.set(id, primaryId);
    else if (records.completions.has(id)) members.set(id, primaryId);
  }
  return { members, pending, owners };
}

/** Replay against recorded ownership at submission. Later collection cannot repair an early link. */
export function submittedAssessments(
  record: ReviewFeedbackRecord,
  ancestry: () => readonly unknown[],
) {
  let members: Map<string, string> | undefined;
  return record.assessments.filter(({ duplicateOf }) => {
    const target = duplicateOf?.executionId;
    if (target === undefined || target === record.executionId) return true;
    members ??= comparisonMembers(ancestry()).members;
    return members.has(target) && members.get(target) === members.get(record.executionId);
  });
}
