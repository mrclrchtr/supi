import { randomUUID } from "node:crypto";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import {
  type AgentRunContext,
  contextDelta,
  type RunConversationFormat,
} from "@mrclrchtr/supi-agent-runtime/api";

const CHECKPOINT_VERSION = 1;
const CHECKPOINT_TOOL_NAMES = new Set(["agent_run", "agent_result"]);
const TERMINAL_STATUSES = new Set(["completed", "failed", "canceled", "timeout"]);
const SAFE_FAILURE_CODES = new Set([
  "session-creation-failed",
  "session-not-ready",
  "prompt-rejected",
  "missing-completion",
  "provider-error",
  "unexpected-runner-failure",
  "canceled",
  "timeout",
]);

/** Context data saved with one stored Delegation Task Result. */
export interface DelegationCheckpoint {
  readonly version: 1;
  readonly checkpointId: string;
  readonly conversationId: string;
  readonly label: string;
  readonly profileId: string;
  readonly parentCheckpointId: string | null;
  readonly entries: readonly SessionEntry[];
  readonly leafId: string | null;
  readonly runStatus: "completed" | "failed" | "canceled" | "timeout";
  readonly failureCode?: string;
  /** Requested task cwd; omitted when the conversation shares the parent's cwd. */
  readonly cwd?: string;
  /** Present when the conversation runs in the Shared Worktree. */
  readonly sharedWorktree?: true;
}

/** Build a checkpoint delta without repeating entries from the restored parent checkpoint. */
export function createDelegationCheckpoint(options: {
  readonly context: AgentRunContext | undefined;
  readonly baseContext: AgentRunContext | undefined;
  readonly conversationId: string;
  readonly label: string;
  readonly profileId: string;
  readonly parentCheckpointId: string | null;
  readonly runStatus: DelegationCheckpoint["runStatus"];
  readonly failureCode?: string;
  readonly cwd?: string;
  readonly sharedWorktree?: true;
}): DelegationCheckpoint | undefined {
  const delta = contextDelta(options.context, options.baseContext);
  if (!delta) return undefined;
  return {
    version: CHECKPOINT_VERSION,
    checkpointId: randomUUID(),
    conversationId: options.conversationId,
    label: options.label,
    profileId: options.profileId,
    parentCheckpointId: options.parentCheckpointId,
    entries: delta.entries,
    leafId: delta.leafId,
    runStatus: options.runStatus,
    ...(options.failureCode ? { failureCode: options.failureCode } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    ...(options.sharedWorktree ? { sharedWorktree: true as const } : {}),
  };
}

/** Delegation keeps task metadata alongside its checkpoint for validation and damaged list rows. */
export const delegationCheckpointFormat: RunConversationFormat<
  DelegationCheckpoint,
  Record<string, unknown>
> = {
  read: (entry) => ({ records: storedCheckpointTasks(entry) }),
  identify(task) {
    const raw = asRecord(task.checkpoint);
    const conversationId =
      typeof raw?.conversationId === "string" ? raw.conversationId : task.conversationId;
    return {
      ...(typeof conversationId === "string" ? { conversationId } : {}),
      ...(typeof raw?.checkpointId === "string" ? { checkpointId: raw.checkpointId } : {}),
      ...(raw?.parentCheckpointId === null || typeof raw?.parentCheckpointId === "string"
        ? { parentCheckpointId: raw.parentCheckpointId }
        : {}),
    };
  },
  parse(task) {
    const shape = validateCheckpointShape(task.checkpoint);
    if ("record" in shape && hasTaskMetadataMismatch(task, shape.record)) {
      return { error: "Saved context metadata does not match its task result." };
    }
    return shape;
  },
  transitionError(checkpoint, parent) {
    if (
      parent &&
      (parent.label !== checkpoint.label ||
        parent.profileId !== checkpoint.profileId ||
        parent.cwd !== checkpoint.cwd ||
        parent.sharedWorktree !== checkpoint.sharedWorktree)
    ) {
      return "Saved context changes its conversation label, profile, or cwd.";
    }
    return undefined;
  },
  describe: (damage) =>
    ({
      "conflicting-record": "Saved context contains a conflicting checkpoint record.",
      "incomplete-ancestry": "Saved context has an incomplete checkpoint ancestry.",
      "missing-parent": "Saved context refers to a missing or off-branch checkpoint.",
      "invalid-entries": "Saved context entries are invalid or incomplete.",
    })[damage],
};

function storedCheckpointTasks(entry: SessionEntry): Record<string, unknown>[] {
  if (entry.type !== "message" || entry.message.role !== "toolResult") return [];
  if (!CHECKPOINT_TOOL_NAMES.has(entry.message.toolName)) return [];
  const details = asRecord(entry.message.details);
  if (!Array.isArray(details?.tasks)) return [];
  return details.tasks.filter(
    (task): task is Record<string, unknown> => asRecord(task) !== undefined && "checkpoint" in task,
  );
}

function hasTaskMetadataMismatch(
  task: Record<string, unknown>,
  checkpoint: DelegationCheckpoint,
): boolean {
  return (
    ("conversationId" in task && task.conversationId !== checkpoint.conversationId) ||
    ("conversationLabel" in task && task.conversationLabel !== checkpoint.label) ||
    ("profileId" in task && task.profileId !== checkpoint.profileId)
  );
}

function validateCheckpointShape(
  value: unknown,
): { record: DelegationCheckpoint } | { error: string } {
  const raw = asRecord(value);
  if (!raw) return { error: "Saved context record is invalid." };
  if (raw.version !== CHECKPOINT_VERSION) {
    return { error: "Saved context uses an unsupported checkpoint version." };
  }
  if (
    typeof raw.checkpointId !== "string" ||
    raw.checkpointId.length === 0 ||
    raw.checkpointId.length > 128 ||
    typeof raw.conversationId !== "string" ||
    raw.conversationId.length === 0 ||
    raw.conversationId.length > 128 ||
    typeof raw.label !== "string" ||
    raw.label.length === 0 ||
    raw.label.length > 64 ||
    typeof raw.profileId !== "string" ||
    raw.profileId.length === 0 ||
    raw.profileId.length > 64 ||
    (raw.parentCheckpointId !== null &&
      (typeof raw.parentCheckpointId !== "string" ||
        raw.parentCheckpointId.length === 0 ||
        raw.parentCheckpointId.length > 128)) ||
    !Array.isArray(raw.entries) ||
    raw.entries.length === 0 ||
    (raw.leafId !== null && typeof raw.leafId !== "string") ||
    typeof raw.runStatus !== "string" ||
    !TERMINAL_STATUSES.has(raw.runStatus)
  ) {
    return { error: "Saved context record is invalid." };
  }
  if (
    raw.failureCode !== undefined &&
    (typeof raw.failureCode !== "string" || !SAFE_FAILURE_CODES.has(raw.failureCode))
  ) {
    return { error: "Saved context record is invalid." };
  }
  if (
    raw.cwd !== undefined &&
    (typeof raw.cwd !== "string" || raw.cwd.length === 0 || raw.cwd.length > 4096)
  ) {
    return { error: "Saved context record is invalid." };
  }
  if (raw.sharedWorktree !== undefined && raw.sharedWorktree !== true) {
    return { error: "Saved context record is invalid." };
  }
  return { record: raw as unknown as DelegationCheckpoint };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
