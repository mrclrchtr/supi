import type { Usage } from "@earendil-works/pi-ai";
import type { AgentSession, SessionEntry, UsageRecord } from "@earendil-works/pi-coding-agent";

function addOptional(first: number | undefined, second: number | undefined): number | undefined {
  return first === undefined && second === undefined ? undefined : (first ?? 0) + (second ?? 0);
}

/** A usage delta is provider-reported only when all contributing snapshots are. */
export function isProviderReportedUsageDelta(after: Usage, before: Usage | undefined): boolean {
  return (
    after.cost.totalFromProvider === true &&
    (before === undefined || before.cost.totalFromProvider === true)
  );
}

/** Preserve missing price evidence even when other calls make the aggregate positive. */
function unpricedItems(usage: Usage): number {
  const { cost } = usage;
  if ("unpricedItems" in cost && typeof cost.unpricedItems === "number") return cost.unpricedItems;
  // Failed requests can report empty usage before a priced retry.
  const hasTokens =
    usage.totalTokens ||
    usage.input ||
    usage.output ||
    usage.cacheRead ||
    usage.cacheWrite ||
    usage.cacheWrite1h ||
    usage.reasoning;
  return Number(
    !Number.isFinite(cost.total) ||
      cost.total < 0 ||
      (cost.total === 0 && cost.totalFromProvider !== true && Boolean(hasTokens)),
  );
}

/** Count only new unpriced calls in a continuation, not those from the preceding inspection. */
export function unpricedDelta(after: Usage, before: Usage | undefined) {
  const count = unpricedItems(after) - (before ? unpricedItems(before) : 0);
  return count > 0 ? { unpricedItems: count } : {};
}

/** Add Pi Usage records; the total is provider-reported only when both parts are. */
export function addAgentRunUsage(first: Usage, second: Usage): Usage {
  const cacheWrite1h = addOptional(first.cacheWrite1h, second.cacheWrite1h);
  const reasoning = addOptional(first.reasoning, second.reasoning);
  const missing = unpricedItems(first) + unpricedItems(second);
  return {
    input: first.input + second.input,
    output: first.output + second.output,
    cacheRead: first.cacheRead + second.cacheRead,
    cacheWrite: first.cacheWrite + second.cacheWrite,
    ...(cacheWrite1h === undefined ? {} : { cacheWrite1h }),
    ...(reasoning === undefined ? {} : { reasoning }),
    totalTokens: first.totalTokens + second.totalTokens,
    cost: {
      input: first.cost.input + second.cost.input,
      output: first.cost.output + second.cost.output,
      cacheRead: first.cost.cacheRead + second.cost.cacheRead,
      cacheWrite: first.cost.cacheWrite + second.cost.cacheWrite,
      total: first.cost.total + second.cost.total,
      ...(missing && { unpricedItems: missing }),
      totalFromProvider:
        first.cost.totalFromProvider === true && second.cost.totalFromProvider === true,
    },
  };
}

/** Synchronous parent-session writer for a single model. */
export type AgentRunUsageRecorder = (record: UsageRecord) => void;

/** Full task totals and the portion still chargeable through Pi tool results. */
export interface AgentRunAccounting {
  usage?: Usage;
  /** Null if fully recorded, omitted when the entire total is still outstanding. */
  toolUsage?: Usage | null;
}

/** Only unrecorded usage belongs on Pi tool results. Older owners supply just the total. */
export function remainingTaskUsage(task: AgentRunAccounting): Usage | undefined {
  return task.toolUsage === undefined ? task.usage : (task.toolUsage ?? undefined);
}

/** Combine available usage records, returning undefined when none were reported. */
export function combineAgentRunUsage(usages: readonly (Usage | undefined)[]): Usage | undefined {
  return usages.reduce<Usage | undefined>(
    (total, usage) => (usage ? (total ? addAgentRunUsage(total, usage) : usage) : total),
    undefined,
  );
}

/** Historical data present before a restored Agent Run starts. */
export interface AgentRunUsageBaseline {
  readonly entryIds: ReadonlySet<string>;
  readonly messages: ReadonlySet<object>;
  /** Stable keys match projected copies created for native context edits. */
  readonly messageKeys: ReadonlySet<string>;
  readonly usage?: Usage;
}

/** Snapshot historical usage before the restored run starts. */
export function createAgentRunUsageBaseline(session: AgentSession): AgentRunUsageBaseline {
  const entryIds = new Set<string>();
  const messages = new Set<object>();
  const messageKeys = new Set<string>();
  try {
    for (const entry of session.sessionManager.getEntries()) {
      entryIds.add(entry.id);
      if (entry.type === "message") addBaselineMessage(entry.message, messages, messageKeys);
    }
  } catch {
    // Continue with the live session snapshot when test doubles omit session entries.
  }
  try {
    for (const message of session.messages) addBaselineMessage(message, messages, messageKeys);
  } catch {
    // Usage can still be collected from session entries.
  }
  return { entryIds, messages, messageKeys, usage: collectStatsUsage(session) };
}

/**
 * Collect billed usage created by this Agent Run. A baseline excludes imported session history.
 */
export function collectAgentRunUsage(
  session: AgentSession,
  baseline?: AgentRunUsageBaseline,
): Usage | undefined {
  return collectUsage(session, baseline);
}

type ObserveUsage = (source: unknown, usage: Usage) => void;

/** Partition the same deduplicated snapshot used for totals, without subtracting rounded costs. */
export function recordAgentRunUsage(
  session: AgentSession,
  baseline: AgentRunUsageBaseline | undefined,
  append: AgentRunUsageRecorder,
): AgentRunAccounting {
  const groups = new Map<string, UsageRecord>();
  const remainder: Usage[] = [];
  const usage = collectUsage(session, baseline, (source, item) => {
    const { role, type, provider, responseModel, model } = source as Record<string, unknown>;
    const actual =
      role === "assistant" ? (responseModel ?? model) : type === "usage" ? model : undefined;
    if (typeof provider !== "string" || !provider || typeof actual !== "string" || !actual) {
      remainder.push(item);
      return;
    }
    const key = JSON.stringify([provider, actual]);
    const prior = groups.get(key);
    groups.set(key, {
      kind: "subagent",
      provider,
      model: actual,
      usage: prior ? addAgentRunUsage(prior.usage, item) : item,
    });
  });
  if (!usage || !groups.size) return usage ? { usage } : {};
  for (const record of groups.values()) {
    try {
      append(record);
    } catch {
      // Preserve the failed group for the normal tool-result path, not earlier successes.
      remainder.push(record.usage);
    }
  }
  return { usage, toolUsage: combineAgentRunUsage(remainder) ?? null };
}

function collectUsage(
  session: AgentSession,
  baseline?: AgentRunUsageBaseline,
  observe?: ObserveUsage,
): Usage | undefined {
  const collector: EntryUsageCollector = {
    usages: [],
    observe,
    knownMessages: new Set(),
    knownMessageKeys: new Set(baseline?.messageKeys),
    historicalEntryIds: baseline?.entryIds,
  };
  try {
    for (const entry of session.sessionManager.getEntries())
      collectEntryUsageItem(entry, collector);
  } catch {
    // Older Pi versions may not expose session entries.
  }
  try {
    for (const message of session.messages)
      collectLiveUsage(message, collector, baseline?.messages);
  } catch {
    // Continue with streaming state.
  }
  try {
    collectLiveUsage(session.agent.state.streamingMessage, collector, baseline?.messages);
  } catch {
    // Continue with the best-effort stats snapshot.
  }
  const collected = combineAgentRunUsage(collector.usages);
  if (collected) return collected;
  const currentStats = collectStatsUsage(session);
  return baseline ? subtractUsage(currentStats, baseline.usage) : currentStats;
}

interface EntryUsageCollector {
  readonly usages: Usage[];
  readonly observe?: ObserveUsage;
  readonly knownMessages: Set<object>;
  readonly knownMessageKeys: Set<string>;
  readonly historicalEntryIds?: ReadonlySet<string>;
}

function collectEntryUsageItem(entry: SessionEntry, collector: EntryUsageCollector): void {
  const { historicalEntryIds, knownMessages, knownMessageKeys, usages } = collector;
  if (entry.type === "message") {
    if (isObject(entry.message)) knownMessages.add(entry.message);
    const key = historicalEntryIds ? getMessageKey(entry.message) : undefined;
    if (key) knownMessageKeys.add(key);
    if (!historicalEntryIds?.has(entry.id)) pushUsage(usages, entry.message, collector.observe);
    return;
  }
  if (historicalEntryIds?.has(entry.id)) return;
  if (entry.type === "usage" || entry.type === "compaction" || entry.type === "branch_summary") {
    pushUsage(usages, entry, collector.observe);
  }
}

function addBaselineMessage(
  message: unknown,
  messages: Set<object>,
  messageKeys: Set<string>,
): void {
  if (isObject(message)) messages.add(message);
  const key = getMessageKey(message);
  if (key) messageKeys.add(key);
}

function collectLiveUsage(
  message: unknown,
  collector: EntryUsageCollector,
  history?: ReadonlySet<object>,
): void {
  if (!isObject(message) || collector.knownMessages.has(message) || history?.has(message)) return;
  const key = history ? getMessageKey(message) : undefined;
  if (key && collector.knownMessageKeys.has(key)) return;
  collector.knownMessages.add(message);
  if (key) collector.knownMessageKeys.add(key);
  pushUsage(collector.usages, message, collector.observe);
}

function getMessageKey(value: unknown): string | undefined {
  if (!isObject(value)) return undefined;
  const message = value as Record<string, unknown>;
  if (
    typeof message.role !== "string" ||
    (typeof message.timestamp !== "number" && typeof message.timestamp !== "string")
  ) {
    return undefined;
  }
  const usage = normalizeUsage(message.usage);
  if (!usage) return undefined;
  return JSON.stringify([
    message.role,
    message.timestamp,
    message.provider,
    message.model,
    message.toolCallId,
    message.toolName,
    message.stopReason,
    usage,
  ]);
}

function collectStatsUsage(session: AgentSession): Usage | undefined {
  try {
    const stats = session.getSessionStats();
    const tokens = stats.tokens;
    if (!tokens.input && !tokens.output && !tokens.cacheRead && !tokens.cacheWrite)
      return undefined;
    return {
      input: tokens.input,
      output: tokens.output,
      cacheRead: tokens.cacheRead,
      cacheWrite: tokens.cacheWrite,
      totalTokens: tokens.total,
      cost: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: stats.cost,
      },
    };
  } catch {
    // Usage is optional when Pi cannot expose a stable snapshot.
    return undefined;
  }
}

function pushUsage(usages: Usage[], value: unknown, observe?: ObserveUsage): void {
  const usage = readUsage(value);
  if (usage) {
    usages.push(usage);
    observe?.(value, usage);
  }
}

function subtractUsage(after: Usage | undefined, before: Usage | undefined): Usage | undefined {
  if (!after) return undefined;
  const difference = (next: number, previous: number | undefined) =>
    Math.max(0, next - (previous ?? 0));
  const usage: Usage = {
    input: difference(after.input, before?.input),
    output: difference(after.output, before?.output),
    cacheRead: difference(after.cacheRead, before?.cacheRead),
    cacheWrite: difference(after.cacheWrite, before?.cacheWrite),
    totalTokens: difference(after.totalTokens, before?.totalTokens),
    cost: {
      input: difference(after.cost.input, before?.cost.input),
      output: difference(after.cost.output, before?.cost.output),
      cacheRead: difference(after.cost.cacheRead, before?.cost.cacheRead),
      cacheWrite: difference(after.cost.cacheWrite, before?.cost.cacheWrite),
      total: difference(after.cost.total, before?.cost.total),
      ...unpricedDelta(after, before),
      totalFromProvider: isProviderReportedUsageDelta(after, before),
    },
  };
  return usage.input || usage.output || usage.cacheRead || usage.cacheWrite || usage.cost.total
    ? usage
    : undefined;
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

function readUsage(value: unknown): Usage | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as { usage?: unknown };
  return normalizeUsage(candidate.usage ?? value);
}

function normalizeUsage(value: unknown): Usage | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.input !== "number" ||
    typeof candidate.output !== "number" ||
    typeof candidate.cacheRead !== "number" ||
    typeof candidate.cacheWrite !== "number" ||
    typeof candidate.totalTokens !== "number"
  ) {
    return undefined;
  }
  const cost = candidate.cost;
  const costRecord = cost && typeof cost === "object" ? (cost as Record<string, unknown>) : {};
  const numberOrZero = (number: unknown) => (typeof number === "number" ? number : 0);
  const optionalNumber = (number: unknown) => (typeof number === "number" ? number : undefined);
  const cacheWrite1h = optionalNumber(candidate.cacheWrite1h);
  const reasoning = optionalNumber(candidate.reasoning);
  return {
    input: candidate.input,
    output: candidate.output,
    cacheRead: candidate.cacheRead,
    cacheWrite: candidate.cacheWrite,
    totalTokens: candidate.totalTokens,
    cost: {
      input: numberOrZero(costRecord.input),
      output: numberOrZero(costRecord.output),
      cacheRead: numberOrZero(costRecord.cacheRead),
      cacheWrite: numberOrZero(costRecord.cacheWrite),
      total: numberOrZero(costRecord.total),
      ...(typeof costRecord.unpricedItems === "number" && costRecord.unpricedItems > 0
        ? { unpricedItems: costRecord.unpricedItems }
        : {}),
      ...(typeof costRecord.totalFromProvider === "boolean"
        ? { totalFromProvider: costRecord.totalFromProvider }
        : {}),
    },
    ...(cacheWrite1h === undefined ? {} : { cacheWrite1h }),
    ...(reasoning === undefined ? {} : { reasoning }),
  };
}
