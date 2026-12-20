#!/usr/bin/env node
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseTime, readEntries, sessionFiles } from "./agent-run-routing.mjs";
import { batchEvidence } from "./agent-run-usage/codemode.mjs";

function distribution(values) {
  values.sort((a, b) => a - b);
  const percentile = (p) => values[Math.ceil(values.length * p) - 1] ?? null;
  return { count: values.length, median: percentile(0.5), p90: percentile(0.9) };
}

// Only explicit path fields and Pi clipping notices; never open a logged path.
const paths =
  /(?:full_output_path|fullOutputPath|full output (?:saved to|at))["']?\s*[:=]?\s*["']?(\/[^\s"',}\]]+)/gi;

function evidenceOf({ name, arguments: args }, wrappers) {
  if (name === "codemode" && typeof args?.code === "string")
    return batchEvidence(args.code, wrappers);
  return {
    reads: name === "read" ? [args?.path] : [],
    batches: name === "bash_batch" && Array.isArray(args?.commands) ? [args.commands.length] : [],
  };
}

function countBatch(stats, { bash, batches, pure, other, saved }) {
  stats.helperCalls += batches.length;
  for (const size of batches) stats.helperCommands += size;
  if (bash >= 2) stats.multiBash++;
  if (pure) stats.pure++;
  if (pure && saved) stats.saved++;
  const adopted = batches.length === 1 && batches[0] >= 2 && !other && !bash;
  if (adopted) stats.adopted++;
  return adopted || pure;
}

/** Aggregate assistant calls, joining result text once by outer tool call ID. */
export function measure(sessions, since = -Infinity, until = Infinity) {
  const days = new Set();
  const seen = new Set();
  const source = [];
  const output = [];
  const stats = {
    codemode: 0,
    multiBash: 0,
    pure: 0,
    saved: 0,
    helperCalls: 0,
    helperCommands: 0,
    adopted: 0,
    paths: 0,
    followupReads: 0,
  };
  function count(call, time, session) {
    const evidence = evidenceOf(call, session.wrappers);
    if (time < since || !call.id || seen.has(call.id)) return;
    seen.add(call.id);
    for (const path of evidence.reads) if (session.references.has(path)) stats.followupReads++;
    if (call.name === "codemode") stats.codemode++;
    if (!countBatch(stats, evidence)) return;
    days.add(new Date(time).toISOString().slice(0, 10));
    source.push(
      call.name === "codemode" ? call.arguments.code.length : JSON.stringify(call.arguments).length,
    );
    session.pending.add(call.id);
  }

  function result(message, session) {
    if (!session.pending.delete(message.toolCallId) || !Array.isArray(message.content)) return;
    const value = message.content.map((item) => item.text ?? "").join("");
    output.push(value.length);
    for (const [, path] of value.matchAll(paths)) {
      stats.paths++;
      session.references.add(path);
    }
  }

  function entry({ message, timestamp }, session) {
    if (message?.role === "toolResult") return result(message, session);
    if (message?.role !== "assistant" || !Array.isArray(message.content)) return;
    const time = Date.parse(timestamp);
    if (!(time < until)) return;
    for (const call of message.content) if (call.type === "toolCall") count(call, time, session);
  }

  for (const entries of sessions) {
    const session = { wrappers: new Set(), pending: new Set(), references: new Set() };
    for (const item of entries) entry(item, session);
  }
  const eligible = source.length;
  return {
    ...stats,
    activeDays: days.size,
    eligible,
    wrapperShare: eligible ? stats.saved / eligible : null,
    adoption: eligible ? stats.adopted / eligible : null,
    sourceChars: distribution(source),
    resultChars: distribution(output),
  };
}

function change(before, after) {
  return before && after !== null ? (after - before) / before : null;
}

/** Relative changes are undefined without a nonzero reference. */
export function compare(before, after) {
  const wrapper = change(before.wrapperShare, after.wrapperShare);
  const median = change(before.resultChars.median, after.resultChars.median);
  const p90 = change(before.resultChars.p90, after.resultChars.p90);
  const ready = after.activeDays >= 14 && after.eligible >= 300;
  return {
    ready,
    wrapper,
    median,
    p90,
    met:
      ready &&
      wrapper !== null &&
      wrapper <= -0.75 &&
      after.adoption >= 0.5 &&
      median !== null &&
      median <= 0.1 &&
      p90 !== null &&
      p90 <= -0.25,
  };
}

function* logs(dirs) {
  for (const dir of dirs) {
    for (const file of sessionFiles(dir))
      yield readEntries(file, (line) => line.includes('"message"'));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      since: { type: "string" },
      until: { type: "string" },
      "active-dir": { type: "string", multiple: true },
    },
  });
  if (!positionals.length)
    throw new Error("Expected baseline session directories; see docs/ops/bash-batch-report.md");
  const { adoption: _unused, ...before } = measure(
    logs(positionals),
    parseTime(values.since, "since"),
    parseTime(values.until, "until"),
  );
  const after = values["active-dir"] && measure(logs(values["active-dir"]));
  console.log(JSON.stringify({ before, after, targets: after && compare(before, after) }, null, 2));
}
