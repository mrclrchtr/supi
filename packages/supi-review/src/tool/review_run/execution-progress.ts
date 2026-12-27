import { reviewerModels } from "../../reviewer-models.ts";
import type { ReviewInput, ReviewProgress, ReviewTaskResult } from "../../types.ts";
import type { ReviewExecutionPartialTaskState, ReviewExecutionUpdate } from "./execution.ts";
import type { PreparedReview } from "./workflow.ts";

/** Own the progress snapshots for one batch. Concurrent tasks replace, never mutate, published states. */
export function createExecutionProgress(
  execution: PreparedReview,
  review: ReviewInput,
  onUpdate?: ReviewExecutionUpdate,
) {
  const {
    workspace: { cwd: workspaceCwd },
    snapshot,
    request: { reviewerModel: model, taskModels },
    scope,
  } = execution;
  const totalCount = review.tasks.length;
  let completedCount = 0;
  const presentation = {
    targetTitle: snapshot.title,
    workspacePath: workspaceCwd,
    ...reviewerModels(model, taskModels),
    ...(review.sharedContext ? { sharedContext: review.sharedContext } : {}),
    ...(scope.paths?.length ? { scope } : {}),
    tasks: review.tasks,
    taskIds: review.tasks.map((task) => task.id),
  };
  const taskStates: Record<string, ReviewExecutionPartialTaskState> = Object.fromEntries(
    presentation.taskIds.map((id) => [id, { status: "waiting" }]),
  );

  function publish(text: string) {
    try {
      onUpdate?.({
        content: [{ type: "text", text }],
        details: { ...presentation, taskStates: { ...taskStates }, completedCount, totalCount },
      });
    } catch {
      // Progress presentation cannot change review execution semantics.
    }
  }

  return {
    start() {
      publish("Reviewing frozen Review Workspace…");
    },
    taskStarted(id: string) {
      taskStates[id] = { status: "running" };
      publish(`Task ${id} started`);
    },
    taskProgress(id: string, progress: ReviewProgress) {
      taskStates[id] = { status: "running", progress };
      const tokens = progress.tokens ? `, ${progress.tokens.total} tokens` : "";
      publish(`Task ${id}: ${progress.turns} turns, ${progress.toolUses} tool uses${tokens}`);
    },
    latest(id: string) {
      return taskStates[id].progress;
    },
    taskSettled({ taskId, status }: ReviewTaskResult) {
      taskStates[taskId] = { status };
      completedCount++;
      const verb = status === "completed" ? "complete" : status;
      publish(`Task ${taskId} ${verb} (${completedCount} of ${totalCount})`);
    },
  };
}
