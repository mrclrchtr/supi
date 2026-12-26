import { randomUUID } from "node:crypto";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import {
  type Activity,
  type AgentRunContext,
  type RunConversationConflict,
  type RunConversations,
  type RunConversationTask,
  readRunCheckpoints,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { AgentRunTaskInput } from "../tool/agent_run/schema.ts";
import { type DelegationCheckpoint, delegationCheckpointFormat } from "./checkpoints.ts";
import type { ManagedBatch } from "./controller.ts";

interface ConversationTarget {
  conversationId: string;
  label: string;
  profileId: string;
  parentCheckpointId: string | null;
  context?: AgentRunContext;
  previousRunStatus?: DelegationCheckpoint["runStatus"];
  previousFailureCode?: string;
  /** Requested task cwd; undefined means the parent's cwd. */
  cwd?: string;
  /** The conversation runs in the Shared Worktree without a Worktree Claim. */
  sharedWorktree?: true;
}

/** A new or saved conversation target, or its preflight failure without Profile policy. */
export type ConversationTargetResult = ConversationTarget | { profileId: string; error: string };

/** List-safe saved/live conversation facts, without child context or current Profile policy. */
export interface DelegationConversationCandidate {
  readonly conversationId: string;
  readonly label?: string;
  readonly profileId?: string;
  readonly unavailableReason?: string;
  readonly hasSavedContext: boolean;
  readonly activity?: "busy" | "pending-collection";
  /** Saved task cwd; omitted for the parent's cwd. */
  readonly cwd?: string;
  /** The saved conversation runs in the Shared Worktree. */
  readonly sharedWorktree?: true;
}

/**
 * Resolve targets against one raw active branch during synchronous preflight.
 * Callers retain per-task Profile policy and error ordering. Never retain this resolver across
 * asynchronous startup: launch ownership and checkpoint lineage must be checked again afterward.
 */
export function createConversationTargetResolver(
  branch: readonly SessionEntry[],
): (task: AgentRunTaskInput) => ConversationTargetResult {
  const { conversations } = readRunCheckpoints(branch, delegationCheckpointFormat);
  return (task) => {
    if ("new" in task) {
      return {
        conversationId: randomUUID(),
        label: task.id,
        profileId: task.new.profile,
        parentCheckpointId: null,
        ...workspaceFields(task.new.cwd, task.new.sharedWorktree),
      };
    }
    const conversationId = task.continue.conversationId;
    const saved = conversations.get(conversationId);
    if (!saved) {
      return {
        profileId: "(unknown)",
        error: `Unknown or off-branch conversation reference "${conversationId}". Use agent_list to see saved conversations on this branch.`,
      };
    }
    if (saved.state === "unavailable") {
      return {
        profileId:
          saved.lastValid?.profileId ?? metadata(saved.damaged.profileId) ?? "(unavailable)",
        error: `Conversation "${conversationId}" cannot continue: ${saved.reason}`,
      };
    }
    return {
      conversationId,
      label: saved.latest.label,
      profileId: saved.latest.profileId,
      parentCheckpointId: saved.latest.checkpointId,
      context: saved.context,
      previousRunStatus: saved.latest.runStatus,
      previousFailureCode: saved.latest.failureCode,
      ...workspaceFields(saved.latest.cwd, saved.latest.sharedWorktree),
    };
  };
}

function workspaceFields(
  cwd: string | undefined,
  sharedWorktree: boolean | undefined,
): Pick<ConversationTarget, "cwd" | "sharedWorktree"> {
  return {
    ...(cwd === undefined ? {} : { cwd }),
    ...(sharedWorktree ? { sharedWorktree: true as const } : {}),
  };
}

/** Agent can collect each settled task immediately, even while siblings run. */
export function conversationTasks(batch: ManagedBatch): RunConversationTask[] {
  const results = new Map(batch.handle.snapshot().results.map((task) => [task.taskId, task]));
  return Array.from(batch.data.taskConversations, ([taskId, conversationId]) => {
    const result = results.get(taskId);
    return {
      taskId,
      conversationId,
      state: result
        ? { kind: "assembled", payloadId: result.checkpoint?.checkpointId ?? null }
        : { kind: "running" },
    };
  });
}

function metadata(value: unknown): string | undefined {
  return typeof value === "string" && value.length <= 64 ? value : undefined;
}

type Inspection = ReturnType<
  RunConversations<DelegationCheckpoint, Record<string, unknown>, ManagedBatch>["inspect"]
>;

/** Merge saved and active task metadata without exposing the child context. */
export function listCandidates(inspection: Inspection): DelegationConversationCandidate[] {
  return Array.from(inspection, ([conversationId, { saved, activity, mode, batch }]) => {
    const checkpoint = saved?.state === "available" ? saved.latest : saved?.lastValid;
    const damaged = saved?.state === "unavailable" ? saved.damaged : undefined;
    const live = batch?.handle
      .progress()
      .tasks.find((task) => task.conversationId === conversationId);
    const workspace = live ? batch?.data.taskWorkspaces?.get(live.taskId) : checkpoint;
    return {
      conversationId,
      label: checkpoint?.label ?? metadata(damaged?.conversationLabel) ?? live?.conversationLabel,
      profileId: checkpoint?.profileId ?? metadata(damaged?.profileId) ?? live?.profileId,
      unavailableReason: saved?.state === "unavailable" ? saved.reason : undefined,
      hasSavedContext: saved?.state === "available",
      activity:
        activity === "pending-storage"
          ? mode === "background"
            ? "pending-collection"
            : "busy"
          : activity,
      ...workspaceFields(workspace?.cwd, workspace?.sharedWorktree),
    };
  });
}

/** Keep Agent's recovery instructions for both early preflight and startup conflicts. */
export function conversationConflict(
  conversationId: string,
  reason: RunConversationConflict["reason"] | Activity,
  mode?: ManagedBatch["mode"],
): Error {
  if (reason === "duplicate-target")
    return new Error(`Duplicate conversation target "${conversationId}".`);
  if (reason === "changed-parent") {
    return new Error(
      `Conversation "${conversationId}" changed branches before its follow-up started.`,
    );
  }
  if (reason === "pending-collection" || (reason === "pending-storage" && mode === "background")) {
    return new Error(
      `Conversation "${conversationId}" has completed background work. Collect it with agent_result before continuing.`,
    );
  }
  if (reason === "pending-storage") {
    return new Error(
      `Conversation "${conversationId}" has an Agent Run result that is not stored yet.`,
    );
  }
  return new Error(`Conversation "${conversationId}" already has an active Agent Run.`);
}
