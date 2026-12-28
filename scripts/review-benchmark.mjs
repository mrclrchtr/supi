import { createHash } from "node:crypto";
import { basename, normalize } from "node:path";

function readRange(args, text) {
  const start = args?.offset ?? 1;
  if (typeof args?.path !== "string" || !args.path || !Number.isSafeInteger(start) || start < 1)
    return;
  if (/^\[Line \d+ is .* exceeds .* limit/.test(text)) return;
  const path = normalize(args.path.replace(/^@/, ""));
  const content = text.replace(
    /\n\n\[(?:Showing lines |\d+ more lines in file\.)[^\n]* to continue\.\]$/,
    "",
  );
  const count = content.replace(/\n$/, "").split("\n").length;
  return { path, start, count };
}

function collectReads(calls, content) {
  for (const call of content)
    if (call?.type === "toolCall" && call.name === "read" && call.id)
      calls.set(call.id, call.arguments);
}

function classify(range) {
  if (!range) return "other";
  return ["CLAUDE.md", "AGENTS.md"].includes(basename(range.path)) ? "instructions" : "source";
}

/** Retain only fingerprints and read coordinates, never raw replay text. */
export function replayReads(record) {
  const calls = new Map();
  const outputs = [];
  for (const message of record.messages ?? []) {
    if (!Array.isArray(message?.content)) continue;
    if (message.role === "assistant") collectReads(calls, message.content);
    if (message.role !== "toolResult" || message.isError !== false) continue;
    const text = message.content
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("\n");
    if (text.length < 100) continue;
    const range =
      message.toolName === "read" ? readRange(calls.get(message.toolCallId), text) : undefined;
    const category = classify(range);
    outputs.push({
      category,
      range,
      size: text.length,
      bytes: Buffer.byteLength(text),
      hash: createHash("sha256").update(text).digest("hex"),
    });
  }
  return {
    outputs,
    packetBytes: typeof record.packet === "string" ? Buffer.byteLength(record.packet) : undefined,
  };
}

function counts() {
  return { total: 0, sameAxis: 0, acrossAxes: 0 };
}

function emptyCategoryCounts() {
  return { characters: counts(), lines: counts() };
}

// For N occurrences on K axes: N-K within axes, K-1 across axes, one original.
function observe(metric, { seen, axis }, key, size) {
  metric.total += size;
  if (!seen.has(key)) seen.set(key, new Set());
  const axes = seen.get(key);
  if (axes.has(axis)) metric.sameAxis += size;
  else if (axes.size) metric.acrossAxes += size;
  axes.add(axis);
}

function observeTask(result, task, seen) {
  const scope = { axis: task.profile ?? task.taskId, seen };
  for (const { category, range, size, hash } of task.replay.outputs) {
    observe(result.all.characters, scope, hash, size);
    observe(result[category].characters, scope, `${category}:${hash}`, size);
    if (!range) continue;
    for (let i = 0; i < range.count; i++)
      observe(result[category].lines, scope, `line:${range.path}:${range.start + i}`, 1);
  }
}

function taskMatchKey(task, total) {
  return JSON.stringify([task.taskId, task.mode, task.modelId, task.status, total]);
}

function deliveryMatches(entries, deliveryId) {
  const deliveries = new Map();
  for (const entry of entries) {
    const delivery = deliveryId(entry.message);
    if (delivery && Array.isArray(entry.message.details.results)) {
      for (const result of entry.message.details.results) {
        if (!result?.taskId) continue;
        const id = taskMatchKey(result, result.usage?.totalTokens);
        if (!deliveries.has(id)) deliveries.set(id, new Set());
        deliveries.get(id).add(delivery);
      }
    }
  }
  return deliveries;
}

/** Match debug events conservatively within one session. */
export function instructionUsage(entries, deliveryId) {
  const deliveries = deliveryMatches(entries, deliveryId);
  const events = new Map();
  for (const entry of entries) {
    const event = entry.data;
    if (
      entry.customType !== "supi-debug-event" ||
      event?.source !== "supi-review" ||
      event.category !== "review-task"
    )
      continue;
    const task = event.data;
    if (!Number.isFinite(task?.usage?.total)) continue;
    const id = taskMatchKey(task, task.usage.total);
    events.set(id, events.has(id) ? undefined : task.instructionFileUsage);
  }
  return (result) => {
    const id = taskMatchKey(result, result.usage?.totalTokens);
    return deliveries.get(id)?.size === 1 ? events.get(id) : undefined;
  };
}

/** Build a benchmark row, retaining private task identity only until aggregation. */
export function benchmarkTask(
  result,
  { profile, tokens, cost, round, mode },
  replay,
  instructions,
) {
  const { input, output, cacheRead, cacheWrite } = result.usage ?? {};
  return {
    taskId: result.taskId,
    round,
    mode,
    instructions,
    status: result.status,
    profile,
    modelId: result.modelId ?? null,
    thinking: result.effectiveThinkingLevel ?? null,
    tokens,
    cost,
    input,
    output,
    cacheRead,
    cacheWrite,
    tokensWithoutCacheReads:
      Number.isFinite(tokens) && Number.isFinite(cacheRead) && tokens >= cacheRead
        ? tokens - cacheRead
        : null,
    replay,
    retries: result.submissionRecovery?.attempts?.length,
  };
}

/** Aggregate one model, profile and thinking group. */
export function summarize(tasks, distribution) {
  const { modelId, profile, thinking } = tasks[0];
  const summary = {
    modelId,
    profile,
    thinking,
    tasks: tasks.length,
    missingReplays: tasks.filter((task) => !task.replay).length,
  };
  for (const status of ["completed", "failed", "timeout", "canceled"])
    summary[status] = tasks.filter((task) => task.status === status).length;
  for (const field of [
    "durationMs",
    "traceMs",
    "toolCalls",
    "retries",
    "tokens",
    "tokensWithoutCacheReads",
    "input",
    "output",
    "cacheRead",
    "cacheWrite",
    "cost",
  ]) {
    summary[field] = distribution(tasks.map((task) => task[field]));
  }
  return summary;
}

/** Missing observations do not contribute zeros. */
export function groupMetrics(tasks, distribution) {
  const group = {};
  group.packetBytes = distribution(tasks.map((task) => task.replay?.packetBytes));
  const observed = tasks.filter(
    ({ instructions }) =>
      Number.isFinite(instructions?.indexed) && Number.isFinite(instructions.reached),
  );
  group.instructions = { observed: observed.length, missing: tasks.length - observed.length };
  for (const field of [
    "indexed",
    "reached",
    "readInFull",
    "deliveredByOrientation",
    "mentionedInBash",
  ])
    group.instructions[field] = distribution(
      observed.map((task) => task.instructions[field]),
    ).total;
  return group;
}

/** Compare only initial change tasks from the same deduplicated delivery. */
export function reviewOverlap(rows) {
  const result = {
    reviews: 0,
    tasks: 0,
    missingReplays: 0,
    withCrossAxisMatches: 0,
    all: emptyCategoryCounts(),
    instructions: emptyCategoryCounts(),
    source: emptyCategoryCounts(),
    other: emptyCategoryCounts(),
  };
  for (const row of rows) {
    const tasks = row.tasks.filter((task) => task.mode === "change" && task.round === "initial");
    if (!tasks.length) continue;
    result.reviews++;
    const before = result.all.characters.acrossAxes;
    const seen = new Map();
    for (const task of tasks) {
      result.tasks++;
      if (!task.replay?.outputs) {
        result.missingReplays++;
        continue;
      }
      observeTask(result, task, seen);
    }
    if (result.all.characters.acrossAxes > before) result.withCrossAxisMatches++;
  }
  for (const key of Object.keys(result.all.lines))
    result.all.lines[key] = result.instructions.lines[key] + result.source.lines[key];
  return result;
}
