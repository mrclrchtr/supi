import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { RunBatch, RunBatchHandle, RunBatchOwner } from "./background/types.ts";
import {
  type Activity,
  type DeliveryDecision,
  type RunCheckpointRecord,
  RunConversationConflict,
  type RunConversationFormat,
  type RunConversations,
  type RunConversationTask,
  type SavedRunConversation,
} from "./conversation-types.ts";
import { type RunBranch, readRunBranch } from "./run-checkpoints.ts";

function isCurrent<R extends RunCheckpointRecord, S>(
  saved: SavedRunConversation<R, S> | undefined,
  parentCheckpointId: string | null,
): boolean {
  return (
    saved?.state !== "unavailable" && (saved?.latest.checkpointId ?? null) === parentCheckpointId
  );
}

/** Repeats precede live activity checks. Off-chain references also require a current parent. */
function historyDecision(
  branch: RunBranch<RunCheckpointRecord, unknown>,
  conversationId: string,
  parentCheckpointId: string | null,
  id: string,
): DeliveryDecision | undefined {
  const saved = branch.conversations.get(conversationId);
  if (branch.checkpointIds.has(id)) {
    if (saved?.state !== "available") return "omit";
    return saved.latest.checkpointId === id ? "repeat" : "superseded";
  }
  if (branch.consumed.has(id) || !isCurrent(saved, parentCheckpointId)) return "omit";
  return branch.delivered.has(id) ? "repeat" : undefined;
}

function stored(branch: RunBranch<unknown, unknown>, id: string): boolean {
  return branch.checkpointIds.has(id) || branch.delivered.has(id);
}

/** A stored collection can name a task even when Pi stripped its payload. */
function pendingCollection(
  branch: RunBranch<unknown, unknown>,
  batchId: string,
  task: RunConversationTask,
): Activity | undefined {
  if (task.state.kind === "unassembled" || !branch.collections.get(batchId)?.has(task.taskId)) {
    return "pending-collection";
  }
  if (
    task.state.kind === "assembled" &&
    task.state.payloadId !== null &&
    !stored(branch, task.state.payloadId)
  ) {
    return "pending-storage";
  }
  return undefined;
}

/** Create one session-local coordinator alongside its Run Batch owner. */
export function createRunConversations<
  R extends RunCheckpointRecord,
  S,
  THandle extends RunBatchHandle,
  TData,
>(options: {
  readonly batches: Pick<RunBatchOwner<THandle, TData>, "batches" | "isOnBranch">;
  readonly format: RunConversationFormat<R, S>;
  readonly tasks: (batch: RunBatch<THandle, TData>) => readonly RunConversationTask[];
}): RunConversations<R, S, RunBatch<THandle, TData>> {
  type Batch = RunBatch<THandle, TData>;
  const { batches, format, tasks } = options;
  const starting = new Set<string>();
  const reservations = new Map<string, string>();
  const ended = new WeakSet<Batch>();

  /** Running work locks across branches. Settled work only locks its own launch branch. */
  function taskActivity(
    branch: RunBranch<R, S>,
    batch: Batch,
    task: RunConversationTask,
    onBranch: boolean,
  ): Activity | undefined {
    if (task.state.kind === "running") return "busy";
    if (!onBranch || task.state.kind === "free") return undefined;
    if (batch.mode === "background") return pendingCollection(branch, batch.handle.batchId, task);
    if (ended.has(batch) || branch.toolResults.has(batch.callId)) return undefined;
    return "pending-storage";
  }

  function activity(branch: RunBranch<R, S>, except?: Batch) {
    const active = new Map<string, { activity: Activity; batch: Batch }>();
    for (const batch of batches.batches()) {
      if (batch === except) continue;
      const onBranch = !batch.launchId || batches.isOnBranch(batch);
      for (const task of tasks(batch)) {
        const status = taskActivity(branch, batch, task, onBranch);
        if (!status || active.get(task.conversationId)?.activity === "busy") continue;
        active.set(task.conversationId, { activity: status, batch });
      }
    }
    return active;
  }

  function releaseStored(branch: RunBranch<R, S>): void {
    for (const [id, callId] of reservations) {
      if (stored(branch, id) || branch.toolResults.has(callId)) reservations.delete(id);
    }
  }

  function endForegroundBatches(turnEnded?: boolean): void {
    if (turnEnded === false) return;
    for (const batch of batches.batches()) {
      if (batch.mode !== "foreground" || ended.has(batch)) continue;
      // Legacy navigation can arrive during execution or while the owner finalizes its result.
      if (
        turnEnded ||
        tasks(batch).every(({ state }) => state.kind === "free" || state.kind === "assembled")
      ) {
        ended.add(batch);
      }
    }
  }

  return {
    inspect(branch) {
      const snapshot = readRunBranch(branch, format);
      const result = new Map<
        string,
        {
          saved?: SavedRunConversation<R, S>;
          activity?: Activity;
          batch?: Batch;
          mode?: Batch["mode"];
        }
      >();
      for (const [id, saved] of snapshot.conversations) result.set(id, { saved });
      for (const [id, live] of activity(snapshot)) {
        result.set(id, { ...result.get(id), ...live, mode: live.batch.mode });
      }
      return result;
    },

    async startReserved({ branch, targets }, start) {
      const ids = new Set<string>();
      for (const { conversationId } of targets) {
        if (ids.has(conversationId))
          throw new RunConversationConflict(conversationId, "duplicate-target");
        if (starting.has(conversationId))
          throw new RunConversationConflict(conversationId, "starting");
        ids.add(conversationId);
      }
      const assertCurrent = (current: readonly SessionEntry[]) => {
        if (!ids.size) return;
        const snapshot = readRunBranch(current, format);
        const active = activity(snapshot);
        for (const { conversationId, parentCheckpointId } of targets) {
          const live = active.get(conversationId);
          if (live) throw new RunConversationConflict(conversationId, live.activity, live.batch);
          if (!isCurrent(snapshot.conversations.get(conversationId), parentCheckpointId)) {
            throw new RunConversationConflict(conversationId, "changed-parent");
          }
        }
      };
      assertCurrent(branch);
      for (const id of ids) starting.add(id);
      try {
        return await start(assertCurrent);
      } finally {
        for (const id of ids) starting.delete(id);
      }
    },

    deliver({ batch, callId, branch, payloads }) {
      const snapshot = readRunBranch(branch, format);
      releaseStored(snapshot);
      const active = activity(snapshot, batch);
      const decisions = new Map<string, DeliveryDecision>();
      for (const { payloadId, conversationId, parentCheckpointId } of payloads) {
        const history = historyDecision(snapshot, conversationId, parentCheckpointId, payloadId);
        const reserved = reservations.get(payloadId);
        if (history) {
          decisions.set(payloadId, history);
        } else if (
          (reserved !== undefined && reserved !== callId) ||
          starting.has(conversationId) ||
          active.has(conversationId)
        ) {
          decisions.set(payloadId, "omit");
        } else {
          reservations.set(payloadId, callId);
          decisions.set(payloadId, "include");
        }
      }
      return decisions;
    },

    isCollected(batch, branch) {
      const settled = tasks(batch).filter((task) => task.state.kind !== "running");
      if (!settled.length) return false;
      const snapshot = readRunBranch(branch, format);
      return settled.every((task) => !pendingCollection(snapshot, batch.handle.batchId, task));
    },

    reconcile(branch, releaseUnstored, turnEnded) {
      if (releaseUnstored) {
        reservations.clear();
        endForegroundBatches(turnEnded);
      } else if (reservations.size) {
        releaseStored(readRunBranch(branch, format));
      }
    },
  };
}
