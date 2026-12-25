import type { ReviewTaskResult } from "../../types.ts";
import type { ReviewTaskExecution } from "./execution.ts";

/** Attach resolved criteria facts to one settled task result before observers see it. */
export function applyTaskCriteriaChanges(
  execution: ReviewTaskExecution,
  taskResult: ReviewTaskResult,
): void {
  const criteria = execution.criteria?.get(taskResult.taskId);
  if (criteria?.issues?.length)
    taskResult.issueSources = criteria.issues.map(({ identity }) => identity);
  const changed = criteria?.changed;
  if (changed?.length) taskResult.changedCriteriaFiles = changed;
  const criteriaChanges = execution.criteriaChanges?.get(taskResult.taskId);
  if (criteriaChanges?.length) {
    taskResult.criteriaChanges = criteriaChanges.map((change) => ({ ...change }));
  }
}
