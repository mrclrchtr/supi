/** Session and reviewer replay analysis for the Agent Run usage report. */
import { codemodeBashExecutions } from "./codemode.mjs";
import { CATEGORIES, PLAN_CRITIC_CHECKPOINT_TYPE } from "./constants.mjs";
import { commandCategories } from "./shell-classify.mjs";

/** Tool calls in persisted session entries (or reviewer messages wrapped as entries). */
export function toolCallsOf(entries) {
  const calls = [];
  for (const entry of entries ?? []) {
    const message = entry?.message;
    if (message?.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const item of message.content) {
      if (item?.type !== "toolCall") continue;
      calls.push({ name: String(item.name ?? "unknown"), arguments: item.arguments ?? {} });
    }
  }
  return calls;
}

function recordCommand(command, repeatable, categories, commandCounts) {
  for (const category of commandCategories(command)) categories[category]++;
  if (!repeatable) return;
  const key = command.trim().replace(/\r\n/g, "\n");
  if (key) commandCounts.set(key, (commandCounts.get(key) ?? 0) + 1);
}

function analyzeCodemode(call, shellSources, categories, commandCounts) {
  const code = call.arguments?.code;
  if (typeof code !== "string") return;
  for (const execution of codemodeBashExecutions(code)) {
    if (!execution.command) {
      shellSources.codemodeBashUnresolved++;
      continue;
    }
    shellSources.codemodeBash++;
    if (execution.dynamic) shellSources.codemodeBashDynamic++;
    recordCommand(execution.command, !execution.dynamic, categories, commandCounts);
  }
}

/** Tool counts, heuristic command categories, and repeated commands of one run. */
export function analyzeToolCalls(calls) {
  const tools = Object.create(null);
  const categories = { test: 0, typecheck: 0, build: 0 };
  const shellSources = {
    directBash: 0,
    codemodeBash: 0,
    codemodeBashDynamic: 0,
    codemodeBashUnresolved: 0,
  };
  const commandCounts = new Map();
  for (const call of calls) {
    const name = String(call.name ?? "unknown");
    tools[name] = (tools[name] ?? 0) + 1;
    if (name === "bash") {
      const command = call.arguments?.command;
      if (typeof command !== "string") continue;
      shellSources.directBash++;
      recordCommand(command, true, categories, commandCounts);
    } else if (name === "codemode") {
      analyzeCodemode(call, shellSources, categories, commandCounts);
    }
  }
  let repeatedExtra = 0;
  for (const count of commandCounts.values()) if (count > 1) repeatedExtra += count - 1;
  return { tools, calls: categories, repeatedExtra, shellSources };
}

function emptyMetrics() {
  return {
    runs: 0,
    tools: Object.create(null),
    calls: { test: 0, typecheck: 0, build: 0 },
    runsWith: { test: 0, typecheck: 0, build: 0 },
    repeated: { extraCalls: 0, runsWithRepeated: 0 },
    shellSources: {
      directBash: 0,
      codemodeBash: 0,
      codemodeBashDynamic: 0,
      codemodeBashUnresolved: 0,
    },
  };
}

function addRunMetrics(metrics, run) {
  metrics.runs++;
  for (const [name, count] of Object.entries(run.tools)) {
    metrics.tools[name] = (metrics.tools[name] ?? 0) + count;
  }
  for (const category of CATEGORIES) {
    metrics.calls[category] += run.calls[category];
    if (run.calls[category] > 0) metrics.runsWith[category]++;
  }
  if (run.repeatedExtra > 0) {
    metrics.repeated.runsWithRepeated++;
    metrics.repeated.extraCalls += run.repeatedExtra;
  }
  for (const key of Object.keys(metrics.shellSources)) {
    metrics.shellSources[key] += run.shellSources[key];
  }
}

function entryTime(entry) {
  const raw = entry?.timestamp ?? entry?.message?.timestamp;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const time = Date.parse(raw);
    if (!Number.isNaN(time)) return time;
  }
  return undefined;
}

function inWindow(time, since, until) {
  if (since === undefined && until === undefined) return true;
  if (time === undefined) return false;
  return (since === undefined || time >= since) && (until === undefined || time < until);
}

function taskKey(batchId, taskId) {
  return typeof batchId === "string" && batchId && typeof taskId === "string" && taskId
    ? `${batchId}\0${taskId}`
    : undefined;
}

function validCheckpoint(checkpoint) {
  if (typeof checkpoint !== "object" || checkpoint === null) return false;
  if (typeof checkpoint.checkpointId !== "string" || checkpoint.checkpointId.length === 0) {
    return false;
  }
  return Array.isArray(checkpoint.entries) && checkpoint.entries.length > 0;
}

function createSessionContext() {
  return {
    agentCoverage: {
      taskRows: 0,
      checkpointOccurrences: 0,
      duplicateCheckpoints: 0,
      invalidCheckpoints: 0,
      progressRows: 0,
      repeatedResultRows: 0,
      missingCheckpointRows: 0,
      untimedEntriesSkipped: 0,
    },
    criticCoverage: {
      checkpointEntries: 0,
      duplicateCheckpoints: 0,
      invalidCheckpoints: 0,
      untimedEntriesSkipped: 0,
    },
    agentProfiles: Object.create(null),
    criticMetrics: emptyMetrics(),
    seenAgentCheckpoints: new Set(),
    seenCriticCheckpoints: new Set(),
    checkpointTaskKeys: new Set(),
    terminalRows: [],
    sessionsWithRuns: new Set(),
  };
}

function processCriticEntry(entry, context, sourceIndex, window) {
  const time = entryTime(entry);
  if (!inWindow(time, window.since, window.until)) {
    if (time === undefined) context.criticCoverage.untimedEntriesSkipped++;
    return;
  }
  context.criticCoverage.checkpointEntries++;
  const data = entry.data;
  if (!validCheckpoint(data)) {
    context.criticCoverage.invalidCheckpoints++;
    return;
  }
  if (context.seenCriticCheckpoints.has(data.checkpointId)) {
    context.criticCoverage.duplicateCheckpoints++;
    return;
  }
  context.seenCriticCheckpoints.add(data.checkpointId);
  addRunMetrics(context.criticMetrics, analyzeToolCalls(toolCallsOf(data.entries)));
  context.sessionsWithRuns.add(sourceIndex);
}

function processCheckpointTask(task, details, context, sourceIndex) {
  context.agentCoverage.checkpointOccurrences++;
  const checkpoint = task.checkpoint;
  if (!validCheckpoint(checkpoint)) {
    context.agentCoverage.invalidCheckpoints++;
    return;
  }
  const key = taskKey(details.batchId, task.taskId);
  if (key) context.checkpointTaskKeys.add(key);
  if (context.seenAgentCheckpoints.has(checkpoint.checkpointId)) {
    context.agentCoverage.duplicateCheckpoints++;
    return;
  }
  context.seenAgentCheckpoints.add(checkpoint.checkpointId);
  const hasProfile = typeof task.profileId === "string" && task.profileId.length > 0;
  const profile =
    (typeof checkpoint.profileId === "string" && checkpoint.profileId) ||
    (hasProfile ? task.profileId : "unknown");
  const run = analyzeToolCalls(toolCallsOf(checkpoint.entries));
  context.agentProfiles[profile] ??= emptyMetrics();
  addRunMetrics(context.agentProfiles[profile], run);
  context.sessionsWithRuns.add(sourceIndex);
}

function processAgentTask(task, details, context, sourceIndex) {
  const hasCheckpoint = task.checkpoint !== undefined && task.checkpoint !== null;
  const hasProfile = typeof task.profileId === "string" && task.profileId.length > 0;
  if (!hasCheckpoint && !hasProfile) return;
  context.agentCoverage.taskRows++;
  if (hasCheckpoint) {
    processCheckpointTask(task, details, context, sourceIndex);
    return;
  }
  if (task.status === "starting") {
    context.agentCoverage.progressRows++;
    return;
  }
  context.terminalRows.push({
    key: taskKey(details.batchId, task.taskId),
    profile: task.profileId,
  });
}

function processAgentResult(entry, context, sourceIndex, window) {
  const details = entry.message.details;
  if (!details || !Array.isArray(details.tasks) || details.kind === "review-batch") return;
  const time = entryTime(entry);
  if (!inWindow(time, window.since, window.until)) {
    if (time === undefined && details.tasks.some((task) => task?.profileId || task?.checkpoint)) {
      context.agentCoverage.untimedEntriesSkipped++;
    }
    return;
  }
  for (const task of details.tasks) {
    if (task && typeof task === "object") processAgentTask(task, details, context, sourceIndex);
  }
}

function processEntry(entry, context, sourceIndex, window) {
  if (entry?.type === "custom" && entry.customType === PLAN_CRITIC_CHECKPOINT_TYPE) {
    processCriticEntry(entry, context, sourceIndex, window);
    return;
  }
  const message = entry?.message;
  if (message?.role !== "toolResult") return;
  if (message.toolName !== "agent_run" && message.toolName !== "agent_result") return;
  processAgentResult(entry, context, sourceIndex, window);
}

function resolveTerminalRows(context) {
  for (const row of context.terminalRows) {
    if (row.key && context.checkpointTaskKeys.has(row.key)) {
      context.agentCoverage.repeatedResultRows++;
    } else {
      context.agentCoverage.missingCheckpointRows++;
    }
  }
}

/**
 * Analyze saved session entry lists: deduplicated Agent Run task checkpoints
 * from `agent_run`/`agent_result` results, and Plan Critic checkpoints from
 * custom entries, reported separately.
 */
export function analyzeSessions(sessions, { since, until } = {}) {
  const context = createSessionContext();
  const window = { since, until };
  let sourceIndex = 0;
  for (const entries of sessions) {
    sourceIndex++;
    for (const entry of entries ?? []) processEntry(entry, context, sourceIndex, window);
  }
  resolveTerminalRows(context);
  return {
    sessionsWithRuns: context.sessionsWithRuns.size,
    agentRuns: { coverage: context.agentCoverage, profiles: context.agentProfiles },
    planCritic: { coverage: context.criticCoverage, summary: context.criticMetrics },
  };
}

/** Match only explicitly linked replays. Project each record before retaining it. */
export function reviewerReplayLookup(records, project) {
  const index = new Map();
  for (const record of records) {
    if (reviewRecordStatus(record) !== "valid") continue;
    const { artifactId, task, packetHash } = record;
    if (!index.has(artifactId))
      index.set(artifactId, { id: task?.id, packetHash, value: project(record) });
  }
  return (result) => {
    const replay = index.get(result.audit?.artifactId);
    if (
      !replay ||
      replay.id !== result.taskId ||
      !replay.packetHash ||
      replay.packetHash !== result.packetHash
    )
      return;
    return replay.value;
  };
}

function reviewRecordStatus(record, since, until) {
  if (!record || typeof record !== "object") return "invalid";
  if (record.format !== "supi-review-audit/v1") return "invalid";
  if (typeof record.artifactId !== "string" || !record.artifactId) return "invalid";
  const createdAt = typeof record.createdAt === "string" ? Date.parse(record.createdAt) : NaN;
  if (Number.isNaN(createdAt)) return "invalid";
  if (since !== undefined && createdAt < since) return "outside";
  if (until !== undefined && createdAt >= until) return "outside";
  return "valid";
}

/**
 * Analyze parsed local reviewer replay records (`supi-review-audit/v1`).
 * Replays are deduplicated by artifact id and reported separately from Agent
 * Runs. Invalid records (including `null` for unreadable JSON) are counted in
 * coverage.
 */
export function analyzeReviewReplays(records, { since, until } = {}) {
  const coverage = {
    records: 0,
    invalidRecords: 0,
    duplicatesSkipped: 0,
    outsideWindow: 0,
    withoutMessages: 0,
  };
  const summary = emptyMetrics();
  const seen = new Set();
  for (const record of records) {
    coverage.records++;
    const status = reviewRecordStatus(record, since, until);
    if (status === "invalid") {
      coverage.invalidRecords++;
      continue;
    }
    if (status === "outside") {
      coverage.outsideWindow++;
      continue;
    }
    if (seen.has(record.artifactId)) {
      coverage.duplicatesSkipped++;
      continue;
    }
    seen.add(record.artifactId);
    if (!Array.isArray(record.messages) || record.messages.length === 0) {
      coverage.withoutMessages++;
      continue;
    }
    const entries = record.messages.map((message) => ({ type: "message", message }));
    addRunMetrics(summary, analyzeToolCalls(toolCallsOf(entries)));
  }
  return { coverage, summary };
}
