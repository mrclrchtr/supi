import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { type AgentRunContextDelta, extendContext } from "@mrclrchtr/supi-agent-runtime/api";
import { Value } from "typebox/value";
import { validSlotTimeout } from "../../reviewer-values.ts";
import { resolveReviewThinkingLevel } from "../../thinking.ts";
import { interruptionId, REVIEW_CONVERSATION_PREFIX, stableJson } from "./checkpoint.ts";
import { readSavedReviewConversations, validateAssignment } from "./checkpoint-record.ts";
import { normalizeResolvedTarget, validEndpoints } from "./checkpoint-round.ts";
import type {
  ReviewInterruption,
  ReviewTaskContinuation,
  SavedSecondOpinion,
} from "./checkpoint-types.ts";
import { resolveReviewFollowUp } from "./follow-up.ts";
import { verifyTaskSchema } from "./follow-up-selector.ts";
import { parseInspectionResume } from "./inspection-resume.ts";
import { isRecord } from "./submission-fields.ts";
import type { ResolvedReviewSelection } from "./task-selection.ts";

function savedSecondOpinion(
  value: unknown,
  assignment: ReviewInterruption["assignment"],
  parent: string | null,
): SavedSecondOpinion | undefined {
  if (value === undefined) return;
  assertSecondOpinionAssignment(assignment, parent);
  if (
    !isRecord(value) ||
    typeof value.slot !== "number" ||
    !Number.isSafeInteger(value.slot) ||
    value.slot < 1 ||
    typeof value.model !== "string" ||
    !/^\S+\/\S+$/.test(value.model) ||
    typeof value.timeoutMs !== "number" ||
    !validSlotTimeout(value.timeoutMs / 1000) ||
    typeof value.thinkingLevel !== "string" ||
    typeof value.effectiveThinkingLevel !== "string" ||
    (value.primaryExecutionId !== undefined && typeof value.primaryExecutionId !== "string")
  )
    throw new Error("Invalid saved second opinion.");
  return {
    slot: value.slot,
    primaryExecutionId: value.primaryExecutionId,
    model: value.model,
    thinkingLevel: resolveReviewThinkingLevel(value.thinkingLevel),
    effectiveThinkingLevel: resolveReviewThinkingLevel(value.effectiveThinkingLevel),
    timeoutMs: value.timeoutMs,
  };
}

/** The latest result, not a fresh review, is the next step for a consumed handle. */
export class ConsumedResumeError extends Error {}

function savedResume(resumeId: string, branch: readonly SessionEntry[]) {
  const saved = readSavedReviewConversations(branch);
  if (saved.consumed.has(resumeId))
    throw new ConsumedResumeError(
      "This resume reference has already been used. Check the latest result for a verdict or a replacement resumeId.",
    );
  const result = saved.interruptions.get(resumeId);
  if (!result || !isRecord(result.interruption))
    throw new Error("Unknown or off-branch resume reference.");
  const { resumeId: storedId, ...data } = result.interruption;
  if (
    storedId !== resumeId ||
    data.version !== 1 ||
    interruptionId(data) !== resumeId ||
    typeof result.taskId !== "string"
  )
    throw new Error("The saved inspection is damaged or incompatible.");
  const { conversationId, parentCheckpointId, criteriaDigest, snapshot } = data;
  const checked = validateAssignment(data.assignment, result.taskId);
  if ("error" in checked) throw new Error(checked.error);
  const { assignment } = checked;
  if (
    typeof conversationId !== "string" ||
    !conversationId.startsWith(REVIEW_CONVERSATION_PREFIX) ||
    typeof criteriaDigest !== "string" ||
    !isRecord(snapshot) ||
    typeof snapshot.diffHash !== "string" ||
    typeof snapshot.matchesCommit !== "boolean"
  )
    throw new Error("Missing saved inspection metadata.");
  const target = normalizeResolvedTarget(snapshot.target);
  if (!validEndpoints(target)) throw new Error("Invalid saved target endpoints.");
  return {
    saved,
    taskId: result.taskId,
    originalExecutionId:
      typeof result.originalExecutionId === "string" ? result.originalExecutionId : undefined,
    data,
    assignment,
    conversationId,
    parentCheckpointId,
    criteriaDigest,
    snapshot: {
      target,
      diffHash: snapshot.diffHash,
      matchesCommit: snapshot.matchesCommit,
      ...(typeof snapshot.replayTree === "string" && { replayTree: snapshot.replayTree }),
    },
  };
}

/** Resolve only delivered interruptions. Failed attempts never enter the completed checkpoint chain. */
export function resolveResume(
  resumeId: string,
  branch: readonly SessionEntry[],
): ResolvedReviewSelection {
  const {
    saved,
    originalExecutionId,
    taskId,
    data,
    assignment,
    conversationId,
    parentCheckpointId,
    criteriaDigest,
    snapshot,
  } = savedResume(resumeId, branch);
  const { target } = snapshot;
  const tasks = new Map<string, ReviewTaskContinuation>();
  let verification: ReviewTaskContinuation["verification"];
  if (parentCheckpointId !== null) {
    const parent = resolveReviewFollowUp({ branch, conversationId });
    if (
      parent.kind !== "resolved" ||
      parent.parentCheckpointId !== parentCheckpointId ||
      stableJson(assignment) !== stableJson(parent.assignment)
    )
      throw new Error("The interrupted review's predecessor is unavailable or stale.");
    if (data.verification !== undefined) {
      if (!isRecord(data.verification)) throw new Error("Invalid saved verification.");
      const selector = { verify: { ...data.verification, conversationId } };
      if (!Value.Check(verifyTaskSchema, selector)) throw new Error("Invalid saved verification.");
      verification = { dispositions: selector.verify.dispositions };
    }
    tasks.set(taskId, { ...parent, verification });
  } else if (
    data.verification ||
    saved.conversations.some((item) => item.conversationId === conversationId) ||
    stableJson(target) !== stableJson(assignment.resolvedTarget)
  )
    throw new Error("The interrupted review is stale.");
  const inspection = restoreInspection(data.inspection, tasks.get(taskId));
  const secondOpinion = savedSecondOpinion(data.secondOpinion, assignment, parentCheckpointId);
  const resume: ReviewInterruption = {
    originalExecutionId,
    secondOpinion,
    version: 1,
    resumeId,
    conversationId,
    parentCheckpointId,
    assignment,
    verification,
    criteriaDigest,
    snapshot,
    inspection,
  };
  const from = target.fromCommit;
  return {
    target: target.includeUncommittedChanges
      ? { workingTree: { from } }
      : { committed: { from, to: target.toCommit } },
    review: { tasks: [assignment.task], sharedContext: assignment.sharedContext },
    scope: assignment.scope,
    continuation: { tasks, repositoryRoot: assignment.repositoryRoot, resume },
  };
}

function assertSecondOpinionAssignment(
  assignment: ReviewInterruption["assignment"],
  parent: string | null,
) {
  const { task, resolvedTarget } = assignment;
  if (
    parent !== null ||
    resolvedTarget.includeUncommittedChanges ||
    !resolvedTarget.fromCommit ||
    task.mode !== "change" ||
    task.profile
  )
    throw new Error("Invalid second opinion assignment.");
}

function restoreInspection(value: unknown, parent?: ReviewTaskContinuation) {
  if (isRecord(value) && value.followUp === Boolean(parent)) {
    try {
      const context = extendContext(parent?.baseContext, value.context as AgentRunContextDelta);
      const inspection = parseInspectionResume({ ...value, context });
      if (
        inspection &&
        !parent?.baseContext.entries.some((entry) => entry.id === inspection.packetEntryId)
      )
        return inspection;
    } catch {
      /* Do not expose private context validation details. */
    }
  }
  throw new Error("Missing or invalid inspection context.");
}
