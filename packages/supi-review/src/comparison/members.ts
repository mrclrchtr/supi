import type { ReviewFeedbackRecord } from "../feedback/records.ts";
import type {
  PilotLinkStatus,
  ReviewPilotCompletionRecord,
  ReviewPilotFrozenRecord,
  ReviewPilotStartRecord,
} from "../pilot/records.ts";
import { readReviewEntry } from "./entries.ts";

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

/** Whether the branch carries a valid start or completion of the Review. */
export function branchHasReviewAnchor(branch: readonly unknown[], executionId: string): boolean {
  return branch.some((entry) => {
    const saved = readReviewEntry(entry);
    return (
      (saved?.kind === "start" || saved?.kind === "completion") &&
      saved.record.executionId === executionId
    );
  });
}

function observations(branch: readonly unknown[]) {
  const starts = new Map<string, ReviewPilotStartRecord>();
  const frozen = new Map<string, ReviewPilotFrozenRecord>();
  const completions = new Map<string, ReviewPilotCompletionRecord>();
  const collected = new Set<string>();
  const ambiguous = new Set<string>();
  function remember<T extends { executionId: string }>(index: Map<string, T>, record: T) {
    if (index.has(record.executionId)) ambiguous.add(record.executionId);
    index.set(record.executionId, record);
  }
  for (const entry of branch) {
    const saved = readReviewEntry(entry);
    if (saved?.kind === "start") remember(starts, saved.record);
    else if (saved?.kind === "frozen") remember(frozen, saved.record);
    else if (saved?.kind === "completion") remember(completions, saved.record);
    else if (saved?.kind === "collection") collected.add(saved.executionId);
  }
  return { starts, frozen, completions, collected, ambiguous };
}

/** A copied execution ID alone does not make a completion belong to a start. */
export function sameParticipant(
  start: ReviewPilotStartRecord,
  completion: ReviewPilotCompletionRecord,
): boolean {
  return (
    start.sessionId === completion.sessionId &&
    start.projectKey === completion.projectKey &&
    start.role === completion.role &&
    (completion.workload === undefined ||
      start.workload === undefined ||
      start.workload === completion.workload) &&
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
      (completion.workload !== undefined && completion.workload !== "committed-change") ||
      completion.primaryExecutionId !== undefined ||
      !matches(evidence, completion.evidence))
  )
    return undefined;
  return evidence;
}

/**
 * Check a requested link against the owning branch. A new link needs evidence frozen before the
 * primary's reviewers ran; a completion alone cannot replace it. A repeated diff is never an anchor.
 */
export function checkComparisonLink(
  branch: readonly unknown[],
  extra: ReviewPilotStartRecord,
  target: { fromCommit?: string; toCommit?: string; diffHash?: string },
): PilotLinkStatus {
  const id = extra.requestedPrimaryExecutionId;
  const records = observations(branch);
  const primary = id ? records.starts.get(id) : undefined;
  if (
    !primary ||
    !validEvidence(records.frozen.get(primary.executionId)?.evidence) ||
    !sameOwner(primary, extra)
  )
    return "ineligible";
  const evidence = primaryEvidence(primary, records);
  if (!evidence) return "ineligible";
  return evidence.fromCommit === target.fromCommit &&
    evidence.toCommit === target.toCommit &&
    (target.diffHash === undefined || evidence.diffHash === target.diffHash)
    ? "ok"
    : "mismatch";
}

/** Additional attempts have a single fresh change task and an explicit slot. */
export function eligibleAdditional(start: ReviewPilotStartRecord) {
  return (
    start.role === "additional" &&
    start.slot !== undefined &&
    Number.isInteger(start.slot) &&
    start.slot > 0 &&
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
  const records = observations(branch);
  for (const [id, start] of records.starts) {
    const primaryId = memberPrimary(records, start);
    if (!primaryId || !start.sessionId) continue;
    owners.set(id, start.sessionId);
    if (start.delivery === "background" && !records.collected.has(id)) pending.set(id, primaryId);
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
