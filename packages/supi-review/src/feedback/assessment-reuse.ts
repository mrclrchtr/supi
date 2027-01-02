import { reportEntry, savedAssessments } from "../comparison/delivery.ts";
import type { ReviewStoredTaskResult } from "../tool/review_run/checkpoint-types.ts";
import { sameFinding } from "../tool/review_run/reconciliation.ts";
import { isRecord } from "../tool/review_run/submission-fields.ts";
import type { ReusedAssessment } from "../types.ts";
import { assessmentLookup } from "./assessments.ts";

type Completed = Extract<ReviewStoredTaskResult, { status: "completed" }>;

/** Only an unambiguous link to the identical advisory can continue a judgment. */
function predecessor(task: Completed, position: number) {
  const finding = task.findings[position];
  if (
    task.assessment !== "verification" ||
    !finding ||
    finding.blocksAcceptance ||
    task.coverage.status !== "complete" ||
    task.criteriaCoverage.status !== "complete" ||
    task.criteriaChanges?.length ||
    task.reopened.some((row) => row.currentFinding === position + 1)
  )
    return;
  const links = task.reconciliation.filter(
    (row) => row.disposition === "open" && row.currentFinding === position + 1,
  );
  const [link] = links;
  if (
    links.length === 1 &&
    link.disposition === "open" &&
    link.unchanged &&
    sameFinding(link.finding, finding)
  )
    return link.reference;
}

/** Checkpoints have already passed continuation validation. Only complete, measured
 * deliveries on this branch can supply an assessment address. */
function deliveredHistory(branch: readonly unknown[]) {
  const history = new Map<
    string,
    { executionId: string; task: Record<string, unknown>; parent: unknown }
  >();
  for (const entry of branch) {
    const report = reportEntry(entry);
    if (!report || (report.toolName === "agent_result" && report.complete !== true)) continue;
    for (const task of report.results) {
      if (!isRecord(task) || !isRecord(task.checkpoint)) continue;
      const { checkpointId, parentCheckpointId } = task.checkpoint;
      if (typeof checkpointId === "string")
        history.set(checkpointId, {
          executionId: report.executionId,
          task,
          parent: parentCheckpointId,
        });
    }
  }
  return history;
}

function previousPosition(
  raw: Record<string, unknown>,
  task: Completed,
  findingPosition: number,
  reference: string,
) {
  if (
    raw.taskId !== task.taskId ||
    raw.conversationId !== task.conversationId ||
    raw.status !== "completed" ||
    !Array.isArray(raw.findingReferences) ||
    !Array.isArray(raw.findings)
  )
    return;
  const position = raw.findingReferences.indexOf(reference);
  if (
    position >= 0 &&
    raw.findings[position] &&
    sameFinding(raw.findings[position], task.findings[findingPosition])
  )
    return position;
}

function inheritedReference(raw: Record<string, unknown>, position: number) {
  if (
    !savedAssessments(raw).some((item) => item.findingPosition === position) ||
    !Array.isArray(raw.reconciliation)
  )
    return;
  const links = raw.reconciliation.filter(
    (row) => isRecord(row) && row.currentFinding === position + 1,
  );
  const [link] = links;
  if (
    links.length === 1 &&
    link.disposition === "open" &&
    link.unchanged === true &&
    typeof link.reference === "string"
  )
    return link.reference;
}

/** Stop at the latest explicit judgment, including corrections to an intermediate
 * delivery. Never bridge a missing or previously unassessed round. */
function sourceFor(
  {
    history,
    lookup,
  }: { history: ReturnType<typeof deliveredHistory>; lookup: ReturnType<typeof assessmentLookup> },
  task: Completed,
  findingPosition: number,
  repeat?: { checkpointId: string },
): ReusedAssessment | undefined {
  let reference = predecessor(task, findingPosition);
  if (!reference) return;
  let parent: unknown = repeat?.checkpointId ?? task.checkpoint?.parentCheckpointId;
  if (repeat) reference = task.findingReferences?.[findingPosition];
  const seen = new Set<string>();
  while (reference && typeof parent === "string" && !seen.has(parent)) {
    seen.add(parent);
    const previous = history.get(parent);
    if (!previous) return;
    const position = previousPosition(previous.task, task, findingPosition, reference);
    if (position === undefined) return;
    const judgment = lookup(previous.executionId, {
      taskId: task.taskId,
      findingPosition: position,
    });
    if (judgment) {
      if (
        judgment.correctness !== "confirmed" ||
        judgment.relevance !== "relevant" ||
        judgment.duplicateOf
      )
        return;
      return {
        findingPosition,
        sourceExecutionId: previous.executionId,
        sourcePosition: position,
        sourceReference: reference,
      };
    }
    reference = inheritedReference(previous.task, position);
    parent = previous.parent;
  }
}

/** Reproduce the first collection's presentation without replaying feedback or checkpoints. */
export function restoreAssessments(
  results: readonly ReviewStoredTaskResult[],
  first: readonly unknown[],
  branch: readonly unknown[],
  executionId: string,
) {
  const context = { history: deliveredHistory(branch), lookup: assessmentLookup(branch) };
  return results.map((task) => {
    if (task.status !== "completed" || task.assessment !== "verification") return task;
    const saved = first.find(
      (row) =>
        isRecord(row) && row.taskId === task.taskId && row.conversationId === task.conversationId,
    );
    if (!isRecord(saved) || !isRecord(saved.checkpoint)) return task;
    const { checkpointId } = saved.checkpoint;
    if (
      typeof checkpointId !== "string" ||
      context.history.get(checkpointId)?.executionId !== executionId
    )
      return task;
    // The original delivery remains historical. Current or intermediate corrections
    // take priority over that snapshot when deciding whether to skip verification.
    const reusedAssessments = savedAssessments(saved).flatMap(
      ({ findingPosition }) => sourceFor(context, task, findingPosition, { checkpointId }) ?? [],
    );
    return reusedAssessments.length ? { ...task, reusedAssessments } : task;
  });
}

/** Attach delivery-only provenance without changing findings, verdicts or checkpoint history. */
export function reuseAssessments(results: ReviewStoredTaskResult[], branch: readonly unknown[]) {
  if (
    !results.some(
      (task) =>
        task.status === "completed" &&
        task.assessment === "verification" &&
        task.reconciliation.some((row) => row.disposition === "open" && row.unchanged),
    )
  )
    return results;
  const context = { history: deliveredHistory(branch), lookup: assessmentLookup(branch) };
  return results.map((task) => {
    if (task.status !== "completed" || task.assessment !== "verification" || !task.checkpoint)
      return task;
    const reusedAssessments = task.findings.flatMap(
      (_, position) => sourceFor(context, task, position) ?? [],
    );
    return reusedAssessments.length ? { ...task, reusedAssessments } : task;
  });
}
