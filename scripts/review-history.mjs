#!/usr/bin/env node
/** Read-only inventory of structured Review results in parent Pi sessions. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseTime, readEntries, sessionFiles } from "./agent-run-routing.mjs";
import * as metrics from "./review-benchmark.mjs";

function key(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function repository(root) {
  return key(resolve(root).replace(/-wt\d+$/, ""));
}

function profileKey(profile) {
  if (typeof profile !== "string" || !profile) return null;
  return ["standards", "spec", "states"].includes(profile) ? profile : key(profile);
}

function median(sorted) {
  const middle = Math.floor(sorted.length / 2);
  if (!sorted.length) return null;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function metric(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  const q1 = median(sorted.slice(0, Math.floor(n / 2)));
  const q3 = median(sorted.slice(Math.ceil(n / 2)));
  return {
    samples: n,
    highOutliers: n < 4 ? [] : sorted.filter((value) => value > q3 + 1.5 * (q3 - q1)),
    total: n ? sorted.reduce((a, b) => a + b, 0) : null,
    median: median(sorted),
    max: sorted.at(-1) ?? null,
  };
}

function taskRow(result, tasks) {
  const profile = tasks.find((task) => task?.id === result.taskId)?.profile;
  const { cost, totalTokens } = result.usage ?? {};
  return {
    profile: profileKey(profile),
    mode: ["change", "state"].includes(result.mode) ? result.mode : null,
    round:
      result.assessment === "verification"
        ? "verify"
        : result.checkpoint?.parentCheckpointId
          ? "continue"
          : result.checkpoint
            ? "initial"
            : "unknown",
    findings: Array.isArray(result.findings) ? result.findings.length : null,
    tokens: Number.isFinite(totalTokens) ? totalTokens : null,
    cost:
      Number.isFinite(cost?.total) &&
      !(typeof cost.unpricedItems === "number" && cost.unpricedItems > 0) &&
      (cost.total > 0 || cost.totalFromProvider === true)
        ? cost.total
        : null,
  };
}

/** Stable identity of a foreground result or collected background batch. */
export function deliveryId(message) {
  if (message?.role !== "toolResult" || message.details?.kind !== "review-batch") return;
  if (message.toolName === "review_run") return message.toolCallId;
  if (message.toolName === "agent_result" && message.details.complete === true)
    return message.details.batchId;
}

function recordedRoot(results) {
  return results
    .map((result) => result.checkpoint?.assignment?.repositoryRoot)
    .find((root) => typeof root === "string" && root);
}

function changeKey(diff) {
  return typeof diff === "string" && diff ? key(diff) : null;
}

function collectPilot(entry, pilots) {
  if (entry?.type !== "custom" || entry.customType !== "supi-review-pilot") return;
  const record = entry.data;
  if (
    record?.version === 1 &&
    record.kind === "review-completion" &&
    record.executionId &&
    Array.isArray(record.tasks)
  )
    pilots.set(record.executionId, record);
}

function resultBytes(content) {
  if (
    !Array.isArray(content) ||
    !content.every((item) => item?.type === "text" && typeof item.text === "string")
  )
    return null;
  return content.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0);
}

function validDelivery(id, time, details) {
  return (
    typeof id === "string" &&
    id &&
    Number.isFinite(time) &&
    Array.isArray(details?.results) &&
    Array.isArray(details.review?.tasks)
  );
}

function reviewEntries(file, benchmark) {
  return readEntries(
    file,
    (line) =>
      line.includes('"review-batch"') ||
      (benchmark?.retention && line.includes('"review_run"')) ||
      line.includes('"session"') ||
      (benchmark && line.includes('"supi-review-pilot"')) ||
      (benchmark?.overlap && line.includes('"review-task"')),
  );
}
function* reports(file, benchmark) {
  const entries = reviewEntries(file, benchmark);
  const calls = benchmark?.retention?.argumentSizes(entries);
  const usage = benchmark?.overlap ? metrics.instructionUsage(entries, deliveryId) : undefined;
  const cwd = entries.find((entry) => entry?.type === "session")?.cwd;
  for (const entry of entries) {
    if (benchmark) collectPilot(entry, benchmark.pilots);
    const message = entry?.message;
    const id = deliveryId(message);
    const time = Date.parse(entry?.timestamp);
    if (!validDelivery(id, time, message?.details)) continue;
    const { results, review, snapshot } = message.details;
    if (benchmark) {
      yield {
        id: key(id),
        time,
        executionId: message.details.executionId,
        argumentBytes: calls?.get(id),
        resultBytes: resultBytes(message.content),
        tasks: results
          .filter((result) => result?.taskId)
          .map((result) => ({
            ...metrics.benchmarkTask(
              result,
              taskRow(result, review.tasks),
              benchmark.replay(result),
              usage?.(result),
            ),
            resumed: Boolean(result.resumedFrom),
            view: benchmark.retention?.deliveryView(result.checkpoint, snapshot),
          })),
      };
      continue;
    }
    const completed = results.filter((result) => result?.status === "completed");
    const root = recordedRoot(completed) ?? cwd;
    if (!completed.length || typeof root !== "string") continue;
    yield {
      id: key(id),
      repository: repository(root),
      change: changeKey(snapshot?.diffHash),
      timestamp: new Date(time).toISOString(),
      delivery: message.toolName === "agent_result" ? "background" : "foreground",
      tasks: completed.map((result) => taskRow(result, review.tasks)),
    };
  }
}

/** Nearest chronological matches to evenly spaced instants, reserving one row per remaining slot. */
function spread(rows, count) {
  if (rows.length <= count) return rows;
  const start = Date.parse(rows[0].timestamp);
  const span = Date.parse(rows.at(-1).timestamp) - start;
  let cursor = 0;
  return Array.from({ length: count }, (_, i) => {
    const target = start + span * (count === 1 ? 0.5 : i / (count - 1));
    const distance = (index) => Math.abs(Date.parse(rows[index].timestamp) - target);
    while (cursor < rows.length - count + i && distance(cursor + 1) <= distance(cursor)) cursor++;
    return rows[cursor++];
  });
}

function sampleChanges(rows, count) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.change || row.tasks.some((task) => task.mode !== "change" || task.round !== "initial"))
      continue;
    if (!groups.has(row.repository)) groups.set(row.repository, new Map());
    const changes = groups.get(row.repository);
    if (!changes.has(row.change)) changes.set(row.change, row);
  }
  return [...groups.values()].flatMap((changes) => spread([...changes.values()], count));
}

/** Count each delivered execution once across repeated collections and copied session branches. */
export function reviewHistory(dir, { repo, since, until, profile, sample } = {}) {
  const project = repo && repository(repo);
  const selectedProfile = profileKey(profile);
  const unique = new Map();
  for (const file of sessionFiles(dir)) {
    for (const row of reports(file)) {
      const previous = unique.get(row.id);
      if (!previous || row.timestamp < previous.timestamp) unique.set(row.id, row);
    }
  }
  const matching = [...unique.values()]
    .filter((row) => {
      const time = Date.parse(row.timestamp);
      if (time < since || time >= until || (project && row.repository !== project)) return false;
      if (selectedProfile) row.tasks = row.tasks.filter((task) => task.profile === selectedProfile);
      return row.tasks.length > 0;
    })
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id));
  const reviews = sample ? sampleChanges(matching, sample) : matching;
  const tasks = reviews.flatMap((row) => row.tasks);
  return {
    reviews,
    findings:
      tasks.length && tasks.every((task) => task.findings !== null)
        ? tasks.reduce((sum, task) => sum + task.findings, 0)
        : null,
    tokens: metric(tasks.map((task) => task.tokens)),
    cost: metric(tasks.map((task) => task.cost)),
  };
}

function distribution(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return {
    ...metric(sorted),
    missing: values.length - sorted.length,
    p90: sorted[Math.ceil(sorted.length * 0.9) - 1] ?? null,
  };
}

async function benchmarkRows(dir, ids, audits, { pilots, overlap, retention, index }) {
  // Keep the usage report's command classifiers off the inventory path.
  const { defaultAuditsDir, readReviewerRecords } = await import("./agent-run-usage.mjs");
  const { reviewerReplayLookup, toolCallsOf } = await import("./agent-run-usage/analysis.mjs");
  const replay = reviewerReplayLookup(
    readReviewerRecords(audits ?? defaultAuditsDir()),
    (record) => ({
      toolCalls:
        Array.isArray(record.messages) && record.messages.length
          ? toolCallsOf(record.messages.map((message) => ({ message }))).length
          : null,
      traceMs: record.trace?.durationMs,
      ...((overlap || retention) && Array.isArray(record.messages) && record.messages.length
        ? metrics.replayReads(record)
        : {}),
    }),
  );
  const unique = new Map();
  for (const file of sessionFiles(dir)) {
    for (const row of reports(file, { pilots, replay, overlap, retention })) {
      retention?.indexViews(row.tasks, index);
      if (ids && !ids.has(row.id)) continue;
      const previous = unique.get(row.id);
      if (!previous || row.time < previous.time) unique.set(row.id, row);
      retention?.repair(unique.get(row.id), unique.get(row.id) === row ? previous : row);
    }
  }
  return [...unique.values()];
}

function groupTasks(rows, pilots, overlap, retention) {
  const groups = new Map();
  for (const row of rows) {
    const pilot = pilots.get(row.executionId);
    row.batchMs = pilot?.durationMs;
    for (const task of row.tasks) {
      const observation = pilot?.tasks.find((item) => item.taskId === task.taskId);
      task.durationMs = observation?.durationMs;
      task.toolCalls = task.replay?.toolCalls;
      task.traceMs = task.replay?.traceMs;
      task.retries = observation ? (observation.recovery?.attempts.length ?? 0) : task.retries;
      const dimensions = retention?.dimensions(task);
      retention?.normalizeUsage(task);
      const group = JSON.stringify([task.modelId, task.profile, task.thinking, dimensions]);
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(task);
    }
  }
  return [...groups.values()].map((tasks) => ({
    ...metrics.summarize(tasks, distribution),
    ...retention?.dimensions(tasks[0]),
    ...(overlap && metrics.groupMetrics(tasks, distribution)),
  }));
}

/** Select by first complete delivery, not replay creation or pilot settlement. */
async function benchmarkReport(dir, cohort, audits, { since, until, overlap, retention }) {
  const ids = cohort === "all" ? null : new Set(readFileSync(cohort, "utf8").trim().split(/\s+/));
  if (ids && [...ids].some((id) => !/^[a-f0-9]{16}$/.test(id)))
    throw new Error("Expected delivery IDs in cohort file");
  const pilots = new Map();
  const index = new Map();
  const rows = (await benchmarkRows(dir, ids, audits, { pilots, overlap, retention, index }))
    .filter((row) => row.time >= since && row.time < until)
    .sort((a, b) => a.id.localeCompare(b.id));
  const groups = groupTasks(rows, pilots, overlap, retention);
  return {
    since: new Date(since).toISOString(),
    until: new Date(until).toISOString(),
    deliveries: rows.length,
    ...(retention
      ? {
          retention: retention.observations(rows, index),
          argumentBytes: distribution(rows.map((row) => row.argumentBytes)),
        }
      : {}),
    ...(overlap ? { overlap: metrics.reviewOverlap(rows) } : {}),
    unmatched: ids ? ids.size - rows.length : 0,
    ...(ids ? {} : { ids: rows.map((row) => row.id) }),
    batchMs: distribution(rows.map((row) => row.batchMs)),
    resultBytes: distribution(rows.map((row) => row.resultBytes)),
    groups,
  };
}

async function retentionModule(values) {
  if (!values.retention) return;
  if (values.benchmark === undefined) throw new Error("--retention requires --benchmark");
  return import("./review-retention.mjs");
}
async function main() {
  const string = { type: "string" };
  const { values } = parseArgs({
    options: {
      "sessions-dir": string,
      "audits-dir": string,
      benchmark: string,
      overlap: { type: "boolean" },
      retention: { type: "boolean" },
      repo: string,
      since: string,
      until: string,
      profile: string,
      sample: string,
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    process.stdout.write(
      "node scripts/review-history.mjs [--sessions-dir PATH] [--repo PATH] [--since DATE|Nd] [--until DATE|Nd] [--profile ID] [--sample N-per-repository] [--benchmark all|IDS_FILE --since DATE --until DATE [--audits-dir PATH] [--overlap] [--retention]]\n",
    );
    return;
  }
  const retention = await retentionModule(values);
  const since = parseTime(values.since, "--since");
  const until = parseTime(values.until, "--until");
  if (since >= until) throw new Error("--since must precede --until");
  const sample = values.sample === undefined ? undefined : Number(values.sample);
  if (sample !== undefined && (!Number.isSafeInteger(sample) || sample < 1))
    throw new Error("--sample must be a positive integer");
  if (values.profile !== undefined && !values.profile.trim())
    throw new Error("--profile must not be empty");
  const dir =
    values["sessions-dir"] ??
    process.env.PI_CODING_AGENT_SESSION_DIR ??
    join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent"), "sessions");
  if (values.benchmark !== undefined) {
    if (
      !values.benchmark ||
      !Number.isFinite(since) ||
      !Number.isFinite(until) ||
      values.repo ||
      values.profile ||
      sample
    )
      throw new Error("--benchmark requires --since and --until instead of inventory filters");
    const report = await benchmarkReport(dir, values.benchmark, values["audits-dir"], {
      since,
      until,
      overlap: values.overlap,
      retention,
    });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  if (values.overlap) throw new Error("--overlap requires --benchmark");
  process.stdout.write(
    `${JSON.stringify(reviewHistory(dir, { ...values, since, until, sample }), null, 2)}\n`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
