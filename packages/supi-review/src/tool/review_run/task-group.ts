import type { ReviewTaskResult } from "../../types.ts";

/** One cancellation scope for all Reviewer Sessions sharing a workspace. */
export function reviewTaskGroup(parent?: AbortSignal) {
  const stop = new AbortController();
  const signal = parent ? AbortSignal.any([parent, stop.signal]) : stop.signal;
  return { signal, finish: (tasks: Promise<ReviewTaskResult>[]) => finishTasks(stop, tasks) };
}

/** Stop and drain sibling sessions before the caller can release their shared workspace. */
async function finishTasks(
  stop: AbortController,
  tasks: Promise<ReviewTaskResult>[],
): Promise<ReviewTaskResult[]> {
  try {
    return await Promise.all(tasks);
  } catch (error) {
    stop.abort();
    await Promise.allSettled(tasks);
    throw error;
  }
}
