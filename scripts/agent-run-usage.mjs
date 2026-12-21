#!/usr/bin/env node
/**
 * Summarize tool and shell usage of saved Agent Runs, Plan Critics, and local
 * reviewer replays. Agent Run checkpoints are deduplicated by checkpoint id
 * across the scanned sessions; Plan Critic checkpoints and reviewer replay
 * JSON are reported separately. See docs/ops/agent-run-usage.md.
 */
/* biome-ignore-all lint/suspicious/noConsole: CLI report output */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseTime, readEntries, sessionFiles } from "./agent-run-routing.mjs";
import { analyzeReviewReplays, analyzeSessions } from "./agent-run-usage/analysis.mjs";
import {
  CATEGORIES,
  PLAN_CRITIC_CHECKPOINT_TYPE,
  PLAN_CRITIC_PROFILE,
} from "./agent-run-usage/constants.mjs";

export {
  analyzeReviewReplays,
  analyzeSessions,
  analyzeToolCalls,
  toolCallsOf,
} from "./agent-run-usage/analysis.mjs";
export { codemodeBashExecutions } from "./agent-run-usage/codemode.mjs";
export { commandCategories } from "./agent-run-usage/shell-classify.mjs";
export { CATEGORIES, PLAN_CRITIC_CHECKPOINT_TYPE, PLAN_CRITIC_PROFILE };

function defaultAgentDir() {
  return process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent");
}

function defaultSessionsDir() {
  return resolve(process.env.PI_CODING_AGENT_SESSION_DIR ?? join(defaultAgentDir(), "sessions"));
}

/** Default local reviewer replay directory. */
export function defaultAuditsDir() {
  return resolve(join(defaultAgentDir(), "supi-review", "audits"));
}

function sortMetrics(metrics) {
  return {
    ...metrics,
    tools: Object.fromEntries(Object.entries(metrics.tools).sort(([a], [b]) => a.localeCompare(b))),
  };
}

function sortReport(report) {
  return {
    ...report,
    agentRuns: {
      coverage: report.agentRuns.coverage,
      profiles: Object.fromEntries(
        Object.entries(report.agentRuns.profiles)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([name, metrics]) => [name, sortMetrics(metrics)]),
      ),
    },
    planCritic: {
      coverage: report.planCritic.coverage,
      summary: sortMetrics(report.planCritic.summary),
    },
    reviewerReplays: {
      coverage: report.reviewerReplays.coverage,
      summary: sortMetrics(report.reviewerReplays.summary),
    },
  };
}

function formatWindow(report) {
  const { since, until } = report.scope;
  if (!since && !until) return "all time";
  return `${since ?? "beginning"} to ${until ?? "now"}`;
}

function printMetrics(entries) {
  console.table(
    entries.map(([profile, metrics]) => ({
      profile,
      runs: metrics.runs,
      "test calls": metrics.calls.test,
      "typecheck calls": metrics.calls.typecheck,
      "build calls": metrics.calls.build,
      "runs w/ test": metrics.runsWith.test,
      "runs w/ typecheck": metrics.runsWith.typecheck,
      "runs w/ build": metrics.runsWith.build,
      "repeated extra": metrics.repeated.extraCalls,
      "runs w/ repeats": metrics.repeated.runsWithRepeated,
    })),
  );
  const shellRows = entries
    .filter(([, metrics]) => metrics.runs > 0)
    .map(([profile, metrics]) => ({
      profile,
      "direct bash": metrics.shellSources.directBash,
      "codemode bash": metrics.shellSources.codemodeBash,
      "codemode dynamic": metrics.shellSources.codemodeBashDynamic,
      "codemode unresolved": metrics.shellSources.codemodeBashUnresolved,
    }));
  if (shellRows.length) console.table(shellRows);
  const toolRows = entries.flatMap(([profile, metrics]) =>
    Object.entries(metrics.tools)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tool, calls]) => ({ profile, tool, calls })),
  );
  if (toolRows.length) console.table(toolRows);
}

function printAgentSection(report) {
  const coverage = report.agentRuns.coverage;
  const entries = Object.entries(report.agentRuns.profiles);
  const runCount = entries.reduce((sum, [, metrics]) => sum + metrics.runs, 0);
  console.log(
    `Agent Runs: ${runCount} runs; ${coverage.checkpointOccurrences} checkpoint rows ` +
      `(${coverage.duplicateCheckpoints} duplicates skipped, ${coverage.invalidCheckpoints} invalid)\n` +
      `Coverage: ${coverage.taskRows} task rows (${coverage.progressRows} progress rows skipped, ` +
      `${coverage.repeatedResultRows} repeated result rows, ${coverage.missingCheckpointRows} missing checkpoint rows)\n` +
      "Heuristic command categories per profile:",
  );
  printMetrics(entries);
}

function printCriticSection(report) {
  const critic = report.planCritic;
  console.log(
    `\nPlan Critic: ${critic.summary.runs} runs; ${critic.coverage.checkpointEntries} checkpoint entries ` +
      `(${critic.coverage.duplicateCheckpoints} duplicates skipped, ${critic.coverage.invalidCheckpoints} invalid)`,
  );
  if (critic.summary.runs > 0 || critic.coverage.checkpointEntries > 0) {
    printMetrics([[PLAN_CRITIC_PROFILE, critic.summary]]);
  }
}

function printReviewerSection(report) {
  const reviewer = report.reviewerReplays;
  console.log(
    `\nReviewer replays: ${reviewer.summary.runs} runs; ${reviewer.coverage.records} records ` +
      `(${reviewer.coverage.invalidRecords} invalid, ${reviewer.coverage.outsideWindow} outside window, ` +
      `${reviewer.coverage.duplicatesSkipped} duplicates skipped, ${reviewer.coverage.withoutMessages} without messages)`,
  );
  if (reviewer.summary.runs > 0) printMetrics([["reviewer", reviewer.summary]]);
}

function printReport(report) {
  console.log(`Agent Run usage report (${formatWindow(report)})\n`);
  console.log(
    `Sessions: ${report.sessions.scanned} scanned, ${report.sessions.withRuns} with Agent Run or Plan Critic checkpoints\n`,
  );
  printAgentSection(report);
  printCriticSection(report);
  printReviewerSection(report);
}

/** Stream replay files without retaining transcripts across records. */
export function* readReviewerRecords(auditsDir, since) {
  if (!existsSync(auditsDir)) return;
  for (const name of readdirSync(auditsDir)) {
    if (!name.endsWith(".json")) continue;
    const file = join(auditsDir, name);
    try {
      if (since !== undefined && statSync(file).mtimeMs < since) continue;
      yield JSON.parse(readFileSync(file, "utf8"));
    } catch {
      yield null;
    }
  }
}

function relevantSessionLine(line) {
  return (
    line.includes(PLAN_CRITIC_CHECKPOINT_TYPE) || /"toolName"\s*:\s*"agent_(run|result)"/.test(line)
  );
}

function buildReport({ sessionsDir, auditsDir, since, until }) {
  const files = sessionFiles(sessionsDir, since);
  const sessions = files.values().map((file) => readEntries(file, relevantSessionLine));
  const analyzed = analyzeSessions(sessions, { since, until });
  const reviewRecords = readReviewerRecords(auditsDir, since);
  return sortReport({
    scope: {
      since: since === undefined ? null : new Date(since).toISOString(),
      until: until === undefined ? null : new Date(until).toISOString(),
    },
    sessions: { scanned: files.length, withRuns: analyzed.sessionsWithRuns },
    agentRuns: analyzed.agentRuns,
    planCritic: analyzed.planCritic,
    reviewerReplays: analyzeReviewReplays(reviewRecords, { since, until }),
  });
}

function helpText() {
  return `Usage: node scripts/agent-run-usage.mjs [options]

  --sessions-dir <path> Session storage (default: PI_CODING_AGENT_SESSION_DIR,
                        then <PI_CODING_AGENT_DIR or ~/.pi/agent>/sessions)
  --audits-dir <path>   Reviewer replay storage (default:
                        <PI_CODING_AGENT_DIR or ~/.pi/agent>/supi-review/audits)
  --since <date|Nd>     Only runs at or after this time (e.g. 7d)
  --until <date>        Only runs before this time
  --output <path>       Also write the JSON report`;
}

function main() {
  const { values } = parseArgs({
    options: {
      "sessions-dir": { type: "string" },
      "audits-dir": { type: "string" },
      since: { type: "string" },
      until: { type: "string" },
      output: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(helpText());
    return;
  }
  const sessionsDir = resolve(values["sessions-dir"] ?? defaultSessionsDir());
  const auditsDir = resolve(values["audits-dir"] ?? defaultAuditsDir());
  const since = parseTime(values.since, "--since");
  const until = parseTime(values.until, "--until");
  const report = buildReport({ sessionsDir, auditsDir, since, until });
  printReport(report);
  if (values.output) writeFileSync(values.output, `${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
