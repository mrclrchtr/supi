import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { readResultCollection } from "./background/collection.ts";
import { extendContext } from "./context.ts";
import type {
  RunCheckpointRecord,
  RunConversationFormat,
  SavedRunConversation,
} from "./conversation-types.ts";

interface RunCheckpoints<R, S> {
  readonly conversations: ReadonlyMap<string, SavedRunConversation<R, S>>;
  readonly checkpointIds: ReadonlySet<string>;
}

/** Read one raw branch without requiring a live batch owner. Damaged IDs still count as stored. */
export function readRunCheckpoints<R extends RunCheckpointRecord, S>(
  branch: readonly SessionEntry[],
  format: RunConversationFormat<R, S>,
): RunCheckpoints<R, S> {
  const { conversations, checkpointIds } = readRunBranch(branch, format);
  return { conversations, checkpointIds };
}

/** One branch snapshot for both chain reconstruction and live batch decisions. */
export interface RunBranch<R, S> extends RunCheckpoints<R, S> {
  readonly delivered: ReadonlySet<string>;
  readonly consumed: ReadonlySet<string>;
  readonly toolResults: ReadonlySet<string>;
  readonly collections: ReadonlyMap<string, ReadonlySet<string>>;
}

/** Index branch facts together so the owner decodes each entry only once per operation. */
export function readRunBranch<R extends RunCheckpointRecord, S>(
  branch: readonly SessionEntry[],
  format: RunConversationFormat<R, S>,
): RunBranch<R, S> {
  const conversations = new Map<string, SavedRunConversation<R, S>>();
  const checkpoints = new Map<string, R>();
  const checkpointIds = new Set<string>();
  const delivered = new Set<string>();
  const consumed = new Set<string>();
  const toolResults = new Set<string>();
  const collections = new Map<string, Set<string>>();

  const index = { format, conversations, checkpoints, checkpointIds };
  for (const entry of branch) {
    const { records, payloads } = format.read(entry);
    for (const stored of records) append(index, stored);
    addIds(delivered, payloads?.delivered);
    addIds(consumed, payloads?.consumed);
    if (entry.type !== "message" || entry.message.role !== "toolResult") continue;
    toolResults.add(entry.message.toolCallId);
    const result = readResultCollection(entry);
    if (!result) continue;
    const tasks = collections.get(result.batchId) ?? new Set<string>();
    addIds(tasks, result.taskIds);
    collections.set(result.batchId, tasks);
  }
  return { conversations, checkpointIds, delivered, consumed, toolResults, collections };
}

function addIds(target: Set<string>, ids: readonly string[] = []): void {
  for (const id of ids) target.add(id);
}

interface ChainIndex<R extends RunCheckpointRecord, S> {
  format: RunConversationFormat<R, S>;
  conversations: Map<string, SavedRunConversation<R, S>>;
  checkpoints: Map<string, R>;
  checkpointIds: Set<string>;
}

function append<R extends RunCheckpointRecord, S>(index: ChainIndex<R, S>, stored: S): void {
  const { format, conversations, checkpoints, checkpointIds } = index;
  const identity = format.identify(stored);
  const predecessor =
    identity.parentCheckpointId == null ? undefined : checkpoints.get(identity.parentCheckpointId);
  const parsed = format.parse(stored, predecessor);
  const record = "record" in parsed ? parsed.record : undefined;
  const checkpointId = record?.checkpointId ?? identity.checkpointId;
  const known = checkpointId !== undefined && checkpointIds.has(checkpointId);
  if (checkpointId !== undefined) checkpointIds.add(checkpointId);
  const conversationId = record?.conversationId ?? identity.conversationId;
  if (conversationId === undefined) return;
  const prior = conversations.get(conversationId);
  if (prior?.state === "unavailable") return;

  const reason = "error" in parsed ? parsed.error : advance(index, parsed.record, known, prior);
  if (reason !== undefined) {
    conversations.set(conversationId, {
      state: "unavailable",
      reason,
      damaged: stored,
      lastValid: prior?.latest,
    });
  }
}

/** Only valid records enter the predecessor index; all identified IDs are reserved by append. */
function advance<R extends RunCheckpointRecord, S>(
  index: ChainIndex<R, S>,
  checkpoint: R,
  known: boolean,
  prior: Extract<SavedRunConversation<R, S>, { state: "available" }> | undefined,
): string | undefined {
  const { format, conversations, checkpoints } = index;
  const { conversationId } = checkpoint;
  if (known) {
    const previous = checkpoints.get(checkpoint.checkpointId);
    if (!previous || canonicalJson(previous) !== canonicalJson(checkpoint)) {
      return format.describe("conflicting-record");
    }
    return undefined;
  }
  if (checkpoint.parentCheckpointId !== (prior?.latest.checkpointId ?? null)) {
    return format.describe(
      checkpoint.parentCheckpointId === null ? "incomplete-ancestry" : "missing-parent",
    );
  }
  const error = format.transitionError?.(checkpoint, prior?.latest);
  if (error !== undefined) return error;
  try {
    const context = extendContext(prior?.context, checkpoint);
    checkpoints.set(checkpoint.checkpointId, checkpoint);
    conversations.set(conversationId, { state: "available", latest: checkpoint, context });
    return undefined;
  } catch {
    return format.describe("invalid-entries");
  }
}

/** Compare parsed JSON records independently of object key order, preserving array order. */
function canonicalJson(record: RunCheckpointRecord): string {
  return JSON.stringify(record, (_key, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const fields = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(fields)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        .map((key) => [key, fields[key]]),
    );
  });
}
