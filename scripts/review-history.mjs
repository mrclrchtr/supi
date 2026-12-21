#!/usr/bin/env node
/** Read-only inventory of structured Review results in parent Pi sessions. */
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseTime, readEntries, sessionFiles } from "./agent-run-routing.mjs";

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
      Number.isFinite(cost?.total) && (cost.total > 0 || cost.totalFromProvider === true)
        ? cost.total
        : null,
  };
}

function deliveryId(message) {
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

function* reports(file) {
  const entries = readEntries(
    file,
    (line) => line.includes('"review-batch"') || line.includes('"session"'),
  );
  const cwd = entries.find((entry) => entry?.type === "session")?.cwd;
  for (const entry of entries) {
    const message = entry?.message;
    const id = deliveryId(message);
    if (typeof id !== "string" || !id) continue;
    const { results, review, snapshot } = message.details;
    if (!Array.isArray(results) || !Array.isArray(review?.tasks)) continue;
    const completed = results.filter((result) => result?.status === "completed");
    const root = recordedRoot(completed) ?? cwd;
    const time = Date.parse(entry.timestamp);
    if (!completed.length || typeof root !== "string" || !Number.isFinite(time)) continue;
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

function main() {
  const string = { type: "string" };
  const { values } = parseArgs({
    options: {
      "sessions-dir": string,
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
      "node scripts/review-history.mjs [--sessions-dir PATH] [--repo PATH] [--since DATE|Nd] [--until DATE|Nd] [--profile ID] [--sample N-per-repository]\n",
    );
    return;
  }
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
  process.stdout.write(
    `${JSON.stringify(reviewHistory(dir, { ...values, since, until, sample }), null, 2)}\n`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
