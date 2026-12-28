import { buildContextEntries, buildSessionContext } from "@earendil-works/pi-coding-agent";
import { replayReads } from "./review-benchmark.mjs";

/** Count serialized foreground arguments once per batch, not once per axis. */
export function argumentSizes(entries) {
  const calls = new Map();
  for (const { message } of entries) {
    if (message?.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const call of message.content)
      if (call.name === "review_run" && call.arguments)
        calls.set(call.id, Buffer.byteLength(JSON.stringify(call.arguments)));
  }
  return calls;
}

/** Keep only changeset read sizes; never persist file names. */
export function deliveryView(checkpoint, snapshot) {
  const changes = snapshot?.changes;
  const paths = Array.isArray(changes) ? new Set(changes.map((change) => change.path)) : null;
  return project(checkpoint, paths);
}

/** Exclude normalized zeros from aggregate cache distributions. */
export function normalizeUsage(task) {
  if (!task.cacheRead) task.cacheRead = null;
  if (!task.cacheWrite) task.cacheWrite = null;
}

/** Project only the active branch. Keep no private text in the cross-delivery index. */
function project(checkpoint, paths) {
  if (!Array.isArray(checkpoint?.entries) || !checkpoint.leafId) return;
  const { entries, leafId, checkpointId, parentCheckpointId } = checkpoint;
  if (
    !entries.length &&
    parentCheckpointId &&
    checkpoint.result?.outcome === "full_review_required"
  )
    return {
      checkpointId,
      parentCheckpointId,
      leafId,
      base: leafId,
      bytes: 0,
      reads: [],
      requests: [],
    };
  const active = buildContextEntries(entries, leafId);
  if (!active.some((entry) => entry.id === leafId)) return;
  const { messages } = buildSessionContext(entries, leafId);
  const reads = replayReads({ messages }).outputs.filter((output) => output.range);
  return {
    checkpointId,
    parentCheckpointId,
    leafId,
    base: active[0]?.parentId,
    compacted: active[0]?.type === "compaction",
    bytes: Buffer.byteLength(JSON.stringify(messages)),
    userBytes: messages
      .filter((m) => m.role === "user")
      .reduce((n, m) => n + Buffer.byteLength(JSON.stringify(m.content)), 0),
    reads: reads.map((output) => output.hash),
    changedReadBytes: paths
      ? reads.filter((output) => paths.has(output.range.path)).reduce((n, o) => n + o.bytes, 0)
      : null,
    requests: active
      .filter((entry) => entry.message?.role === "assistant")
      .map(({ id, message }) => ({
        id,
        time: message.timestamp,
        provider: message.provider,
        model: message.model,
        usage: message.usage,
      })),
  };
}

function counters(requests) {
  if (!requests.length) return null;
  const result = {
    requests: requests.length,
    zeroOrMissingRead: requests.some(
      ({ usage }) => usage?.totalTokens > 0 && usage.cacheRead === 0,
    ),
  };
  for (const field of ["input", "cacheRead", "cacheWrite", "output", "cost"]) {
    const values = requests.map(({ usage }) =>
      field === "cost" ? usage?.cost?.total : usage?.[field],
    );
    const observed =
      values.every(Number.isFinite) && requests.every((r) => r.usage?.totalTokens > 0);
    const ambiguous = ["cacheRead", "cacheWrite", "cost"].includes(field) && values.includes(0);
    result[field] = observed && !ambiguous ? values.reduce((a, b) => a + b, 0) : null;
  }
  return result;
}

/** Compare direct ancestors only. A compacted or missing boundary is not a cache miss. */
export function transition(current, index) {
  if (!current) return { missing: "checkpoint" };
  let last;
  const seen = new Set();
  const visited = new Set();
  let bytes = 0;
  // Each persisted checkpoint stores a delta, not the whole conversation.
  for (let child = current; child.parentCheckpointId; ) {
    const ancestor = index.get(child.parentCheckpointId);
    if (!ancestor) return { missing: "parent" };
    if (visited.has(ancestor) || child.compacted || child.base !== ancestor.leafId)
      return { missing: "boundary" };
    visited.add(ancestor);
    last ??= ancestor.requests.at(-1);
    bytes += ancestor.bytes;
    for (const hash of ancestor.reads) seen.add(hash);
    child = ancestor;
  }
  if (current.compacted) return { missing: "boundary" };
  const requests = current.requests;
  if (!requests.length) return { missing: "requests" };
  const gap = requests[0].time - last?.time;
  const reads = current.reads;
  return {
    provider: requests[0].provider,
    firstModel: requests[0].model,
    previousProvider: last?.provider,
    previousModel: last?.model,
    gapMs: Number.isFinite(gap) && gap >= 0 ? gap : null,
    previousTokens: last?.usage?.totalTokens || null,
    retainedBytes: current.parentCheckpointId ? bytes : null,
    first: counters(requests.slice(0, 1)),
    later: counters(requests.slice(1)),
    newUserBytes: current.userBytes,
    changedReadBytes: current.changedReadBytes,
    reads: reads.length,
    repeatedReads: reads.filter((hash) => seen.has(hash)).length,
  };
}

/** Attach the synthetic run's usage and project findings for the independent fresh arm. */
export function retentionDetails(history, previous, row, result) {
  history.view = project(result.checkpoint);
  history.findings =
    result.findings?.map(({ title, location, description }, i) => ({
      reference: result.findingReferences?.[i],
      location,
      title,
      description: description?.slice(0, 500),
    })) ?? [];
  row.requests = transition(
    history.view,
    new Map([[previous?.view?.checkpointId, previous?.view]]),
  );
  if (row.strategy === "fresh" && history.view && previous?.view)
    row.requests.gapMs = history.view.requests[0]?.time - previous.view.requests.at(-1)?.time;
}

/** Index predecessors even outside the requested cohort and time range. */
export function indexViews(tasks, index) {
  for (const { view } of tasks) if (view?.checkpointId) index.set(view.checkpointId, view);
}

/** Recover a reserved payload without shifting the original delivery time or counting it twice. */
export function repair(first, other) {
  if (!first?.executionId || first.executionId !== other?.executionId) return;
  for (const task of first.tasks) {
    if (task.view) continue;
    const source = other.tasks.find((candidate) => candidate.taskId === task.taskId);
    if (source?.view)
      Object.assign(task, { view: source.view, round: source.round, resumed: source.resumed });
  }
}

/** Distinguish the first actual provider from the reported task model after recovery. */
export function dimensions(task) {
  const first = task.view?.requests[0];
  return {
    round: task.round,
    resumed: task.resumed,
    provider: first?.provider ?? null,
    firstModel: first?.model ?? null,
  };
}

/** One anonymized row per delivered task; retain failed attempts and evidence gaps. */
export function observations(rows, index) {
  return rows.flatMap((row) =>
    row.tasks.map((task) => {
      const {
        round,
        profile,
        modelId,
        thinking,
        status,
        input,
        cacheRead,
        cacheWrite,
        output,
        cost,
        replay,
        view,
      } = task;
      return {
        round,
        profile,
        modelId,
        thinking,
        status,
        input,
        cacheRead,
        cacheWrite: cacheWrite || null,
        output,
        cost,
        packetBytes: replay?.packetBytes ?? null,
        missingReplay: !replay,
        durationMs: task.durationMs ?? task.traceMs ?? null,
        resumed: task.resumed,
        ...(task.resumed ? { missing: "resumed" } : transition(view, index)),
      };
    }),
  );
}
