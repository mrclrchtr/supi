import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSessionProjection } from "@earendil-works/pi-coding-agent";
import { readEntries, sessionFiles } from "./agent-run-routing.mjs";
import { distribution as nearestRanks } from "./bash-batch-report.mjs";
import { sessionCalls } from "./code-tool-session.mjs";
import { deliveryId } from "./review-history.mjs";

function counters() {
  return {
    turns: 0,
    failedTurns: 0,
    zeroInput: 0,
    partialBytes: 0,
    partialCollections: 0,
    failedCollections: 0,
    recollected: 0,
    delegations: 0,
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    completed: 0,
    rejected: 0,
    incomplete: 0,
    unknownUsage: 0,
    offered: 0,
    skill: 0,
    followUp: 0,
    project: 0,
    otherReads: 0,
    repeated: 0,
    repeatSkill: 0,
    repeatFollowUp: 0,
    repeatProject: 0,
    spills: 0,
    report: 0,
    inline: 0,
    overlap: 0,
    git: 0,
    handoff: 0,
    assignments: 0,
    readTurns: 0,
    reads: 0,
    solo: 0,
    nestedReads: 0,
    unknownPaths: 0,
    skillCalls: 0,
    followUpCalls: 0,
    reportCalls: 0,
    repeatGit: 0,
    inputCost: 0,
    cacheReadCost: 0,
    unknownCost: 0,
  };
}

function sum(rows) {
  const totals = counters();
  for (const row of rows) for (const key of Object.keys(totals)) totals[key] += row[key];
  return totals;
}

function content(message) {
  return Array.isArray(message.content)
    ? message.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("")
    : "";
}

function category(path) {
  if (/(?:^|\/)code-review\/SKILL\.md$/.test(path)) return "skill";
  if (/(?:^|\/)code-review\/FOLLOW-UP\.md$/.test(path)) return "followUp";
  if (/(?:^|\/)(?:AGENTS|SPEC|CLAUDE)\.md$/.test(path)) return "project";
  return "otherReads";
}

function sharedLines(report, text, seen) {
  let bytes = 0;
  const lines = new Set(content(report).split("\n"));
  for (const line of text.split("\n")) {
    if (line.trim().length < 12 || !lines.has(line) || seen.has(line)) continue;
    seen.add(line);
    bytes += Buffer.byteLength(line);
  }
  return bytes;
}

function countRead(phase, kind, bytes, repeated) {
  phase[kind] += bytes;
  if (!repeated) return;
  phase.repeated += bytes;
  if (kind === "skill") phase.repeatSkill += bytes;
  if (kind === "followUp") phase.repeatFollowUp += bytes;
  if (kind === "project") phase.repeatProject += bytes;
}

/** Resolve candidate repeats against the context before the read request, not the final leaf. */
function readMeter(entries) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const paths = new Map(),
    matched = new Map();
  return (phase, m, call) => {
    const path = call?.args?.path;
    if (!path || m.isError) return;
    paths.set(m.toolCallId, path);
    const text = content(m),
      bytes = Buffer.byteLength(text);
    const prior =
      call.parent && call.revisit
        ? buildSessionProjection(entries, call.parent, byId).messages.filter(
            (item) => item.role === "toolResult",
          )
        : [];
    const report = prior.find(
      (item) => deliveryId(item) && item.details.output?.fullOutputPath === path,
    );
    const kind = report ? "report" : category(path);
    countRead(
      phase,
      kind,
      bytes,
      prior.some(
        (item) => paths.get(item.toolCallId) === path && !item.isError && content(item) === text,
      ),
    );
    if (!report) return;
    phase.spills++;
    const seen = matched.get(path) ?? new Set();
    phase.overlap += sharedLines(report, text, seen);
    matched.set(path, seen);
  };
}

function recordTurn(phase, entry, { calls, seenPaths }) {
  const m = entry.message;
  if (["aborted", "error"].includes(m.stopReason)) {
    phase.failedTurns++;
    return;
  }
  if (m.usage?.input + m.usage?.cacheRead + m.usage?.cacheWrite === 0) {
    phase.zeroInput++;
    return;
  }
  phase.turns++;
  const tools = Array.isArray(m.content) ? m.content.filter((c) => c.type === "toolCall") : [];
  const reads = tools.filter((c) => c.name === "read");
  if (reads.length) {
    phase.readTurns++;
    phase.reads += reads.length;
    if (tools.length === 1) phase.solo++;
  }
  for (const tool of tools) {
    const args = tool.arguments ?? {};
    calls.set(tool.id, { args, parent: entry.parentId, revisit: seenPaths.has(args.path) });
    if (tool.name === "read") seenPaths.add(args.path);
    if (tool.name === "agent_run") phase.delegations += Buffer.byteLength(JSON.stringify(args));
    if (tool.name === "review_run") phase.assignments += Buffer.byteLength(JSON.stringify(args));
  }

  recordUsage(phase, m.usage);
}

function recordUsage(phase, u) {
  const fields = ["input", "cacheRead", "cacheWrite", "output"];
  if (!fields.every((key) => Number.isFinite(u?.[key]))) {
    phase.unknownUsage++;
    return;
  }
  for (const field of fields) phase[field] += u[field];
  if (Number.isFinite(u.cost?.input) && Number.isFinite(u.cost?.cacheRead)) {
    phase.inputCost += u.cost.input;
    phase.cacheReadCost += u.cost.cacheRead;
  } else phase.unknownCost++;
  phase.end = u.input + u.cacheRead + u.cacheWrite;
  phase.start ??= phase.end;
  phase.initialCache ??= u.cacheRead;
}

function recordDelivery(phase, m, id, { deliveries, seenPaths, reports }) {
  const bytes = Buffer.byteLength(content(m));
  phase.inline += bytes;
  if (m.details.output?.fullOutputPath) {
    if (!deliveries.has(id)) phase.offered++;
    seenPaths.add(m.details.output.fullOutputPath);
    reports.add(m.details.output.fullOutputPath);
  }
  if (deliveries.has(id)) {
    phase.recollected += bytes;
    return;
  }
  deliveries.add(id);
  const { review, results } = m.details;
  if (
    review?.tasks?.length &&
    review.tasks.every((task) =>
      results?.some((result) => result.taskId === task.id && result.status === "completed"),
    )
  )
    phase.completed++;
  else phase.incomplete++;
}

function recordResult(phase, entry, state) {
  const m = entry.message;
  const call = state.calls.get(m.toolCallId);
  readAttempts(phase, entry, call, state.reports);
  if (m.toolName === "read") state.meter(phase, m, call);
  const command = call?.args.command;
  if (
    m.toolName === "bash" &&
    /\bgit\s+(?:diff|log|status|rev-parse|cherry|merge-base)\b/.test(command)
  ) {
    phase.git += Buffer.byteLength(content(m));
    if (state.git.has(command)) phase.repeatGit++;
    state.git.add(command);
  }
  classifyResult(phase, m, state);
}

function classifyResult(phase, m, state) {
  const id = deliveryId(m);
  if (id) recordDelivery(phase, m, id, state);
  else if (m.toolName === "agent_result" && m.details?.kind === "review-batch") {
    phase.partialBytes += Buffer.byteLength(content(m));
    if (m.isError) phase.failedCollections++;
    else phase.partialCollections++;
  } else if (["agent_run", "agent_result"].includes(m.toolName))
    phase.handoff += Buffer.byteLength(content(m));
  else if (m.toolName === "review_run" && m.isError) phase.rejected++;
}

/** Nested previews identify attempts, never the number of bytes returned by a nested tool. */
function readAttempts(phase, entry, call, paths) {
  const nested = entry.message.toolName === "codemode";
  const reads = nested
    ? (sessionCalls([entry])[0]?.nested ?? [])
    : [{ name: entry.message.toolName, arguments: call?.args }];
  for (const read of reads) {
    if (read.name !== "read") continue;
    if (nested) phase.nestedReads++;
    const path = read.arguments?.path;
    if (!path) phase.unknownPaths++;
    else if (paths.has(path)) phase.reportCalls++;
    else if (category(path) === "skill") phase.skillCalls++;
    else if (category(path) === "followUp") phase.followUpCalls++;
  }
}

/** Measure recorded parent work in file order. A user message starts a new phase. */
export function measureSession(entries) {
  const phases = [],
    deliveries = new Set();
  const state = {
    meter: readMeter(entries),
    calls: new Map(),
    seenPaths: new Set(),
    git: new Set(),
    reports: new Set(),
    deliveries,
  };
  let phase;
  for (const entry of entries) {
    const m = entry.message;
    if (!["assistant", "user", "toolResult"].includes(m?.role)) continue;
    if (!phase || m.role === "user") {
      phase = counters();
      phases.push(phase);
    }
    if (m.role === "assistant") recordTurn(phase, entry, state);
    if (m.role === "toolResult") recordResult(phase, entry, state);
  }
  return { phases, totals: sum(phases), deliveries };
}

function summarize(rows) {
  const totals = sum(rows);
  const distribution = {};
  for (const key of Object.keys(totals)) {
    const values = rows.map((row) => row[key]);
    distribution[key] = { positive: values.filter(Boolean).length, ...nearestRanks(values) };
  }
  return {
    sessions: rows.length,
    multipleModels: rows.filter((r) => r.models > 1).length,
    missingModel: rows.filter((r) => !r.models).length,
    multipleThinking: rows.filter((r) => r.levels > 1).length,
    missingThinking: rows.filter((r) => !r.levels).length,
    totals,
    distribution,
    multipleSkills: rows.filter((r) => r.skillCalls > 1).length,
    multipleFollowUps: rows.filter((r) => r.followUpCalls > 1).length,
    compacted: rows.filter((r) => r.compacted).length,
    branched: rows.filter((r) => r.branched).length,
  };
}

/** Exclude overlapping histories rather than counting a copied coordinator prefix twice. */
function cohort(dir, until) {
  const seen = new Set(),
    rows = [];
  let omittedTurns = 0,
    omittedDeliveries = 0;
  let duplicates = 0,
    partial = 0;
  for (const file of sessionFiles(dir).sort()) {
    const before = (e) => Date.parse(e.timestamp) < until;
    if (
      readEntries(file, (line) => line.includes('"review-batch"')).filter(
        (e) => before(e) && deliveryId(e.message),
      ).length < 2
    )
      continue;
    const entries = readEntries(file).filter(before);
    const { totals, deliveries } = measureSession(entries);
    if (totals.completed < 2) {
      partial++;
      continue;
    }
    const ids = [
      ...deliveries,
      ...entries
        .filter((e) => e.message?.role === "assistant")
        .map((e) => `${e.id}:${e.timestamp}`),
    ];
    if (ids.some((id) => seen.has(id))) {
      duplicates++;
      omittedTurns += ids.slice(deliveries.size).filter((id) => !seen.has(id)).length;
      omittedDeliveries += [...deliveries].filter((id) => !seen.has(id)).length;
      continue;
    }
    for (const id of ids) seen.add(id);
    rows.push({
      ...totals,
      models: new Set(
        entries
          .filter((e) => e.message?.role === "assistant" && e.message.model)
          .map((e) => [e.message.provider, e.message.model].join("/")),
      ).size,
      levels: new Set(
        entries.filter((e) => e.type === "thinking_level_change").map((e) => e.thinkingLevel),
      ).size,
      compacted: entries.some((e) => e.type === "compaction"),
      branched: entries.some((e, i) => i > 1 && e.parentId !== entries[i - 1].id),
    });
  }
  return {
    duplicates,
    omittedTurns,
    omittedDeliveries,
    partial,
    all: summarize(rows),
    linear: summarize(rows.filter((r) => !r.compacted && !r.branched)),
    pair: summarize(rows.filter((r) => r.completed === 2)),
    long: summarize(rows.filter((r) => r.completed > 2)),
    offered: summarize(rows.filter((r) => r.offered)),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [path, cutoff] = process.argv.slice(2);
  if (!path) throw new Error("Expected session.jsonl or directory and exclusive ISO cutoff");
  if (path.endsWith(".jsonl")) {
    const { phases, totals } = measureSession(readEntries(path));
    console.log(JSON.stringify({ phases, totals }));
  } else {
    const until = Date.parse(cutoff);
    if (!Number.isFinite(until)) throw new Error("Expected exclusive ISO cutoff");
    console.log(JSON.stringify(cohort(path, until)));
  }
}
