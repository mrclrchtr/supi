#!/usr/bin/env node
/**
 * Summarize saved Review pilot measurements and Finding Assessments from local Pi session
 * files: whole-Review and per-task counts, timings, recovery, assessment coverage, relevant-hit
 * yield, comparison groups with their context, and observational limits. Read-only and
 * aggregate: finding text, prompts, project paths and session transcripts never appear in the
 * console or JSON report. Metrics come from the supi-review pilot report reader.
 */
/* biome-ignore-all lint/suspicious/noConsole: CLI report output */
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createJiti } from "jiti";
import { parseTime } from "./agent-run-routing.mjs";

const jiti = createJiti(import.meta.url);
const { readReviewPilotReport } = await jiti.import("../packages/supi-review/src/pilot/report.ts");

function defaultAgentDir() {
  return process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent");
}

function defaultSessionsDir() {
  return resolve(process.env.PI_CODING_AGENT_SESSION_DIR ?? join(defaultAgentDir(), "sessions"));
}

function formatWindow(scope) {
  const { since, until } = scope;
  if (!since && !until) return "all time";
  return `${since ?? "beginning"} to ${until ?? "now"}`;
}

function formatRate(rate) {
  if (rate.rate === null) return `unavailable (${rate.numerator}/${rate.denominator})`;
  return `${(rate.rate * 100).toFixed(1)}% (${rate.numerator}/${rate.denominator})`;
}

function formatYield(rate) {
  if (rate.rate === null) return `unavailable (${rate.numerator}/${rate.denominator})`;
  return `${rate.rate.toFixed(2)}/Review (${rate.numerator}/${rate.denominator})`;
}

function formatMs(ms) {
  if (ms === null) return "unavailable";
  return ms < 1_000 ? `${Math.round(ms)}ms` : `${(ms / 1_000).toFixed(1)}s`;
}

function formatTiming(timing) {
  if (timing.samples === 0) return `unavailable (n=0)`;
  return `median ${formatMs(timing.medianMs)}, p90 ${formatMs(timing.p90Ms)} (n=${timing.samples})`;
}

function formatUsage(usage) {
  return Object.entries(usage)
    .map(
      ([field, { total, observed, missing }]) =>
        `${field} ${total ?? "unavailable"} (${observed} observed, ${missing} missing)`,
    )
    .join("; ");
}

function formatCounts(counts) {
  const entries = Object.entries(counts).sort(([left], [right]) => left.localeCompare(right));
  return entries.length === 0
    ? "none"
    : entries.map(([key, value]) => `${key}×${value}`).join(", ");
}

function formatReviewStatus(status) {
  return `completed ${status.completed}, failed ${status.failed}, canceled ${status.canceled}`;
}

function formatTaskStatus(status) {
  return (
    `completed ${status.completed}, failed ${status.failed}, ` +
    `canceled ${status.canceled}, timeout ${status.timeout}`
  );
}

function formatOutcomes(outcomes) {
  return (
    `clean ${outcomes.clean}, findings ${outcomes.findings}, incomplete ${outcomes.incomplete}, ` +
    `failed ${outcomes.failed}, canceled ${outcomes.canceled}, timeout ${outcomes.timeout}` +
    (outcomes.verification ? `; partial verification ${formatCounts(outcomes.verification)}` : "")
  );
}

function formatAttempts(attempts) {
  if (attempts.length === 0) return "none";
  return attempts
    .map((attempt) => `${attempt.kind} ${attempt.modelId} ${attempt.outcome}×${attempt.attempts}`)
    .join(", ");
}

function formatExcluded(excluded) {
  return (
    `missing completion ${excluded.missingCompletion}, incomplete results ${excluded.incompleteResults}, ` +
    `unassessed ${excluded.unassessed}, partially assessed ${excluded.partiallyAssessed}, ` +
    `unknown usefulness ${excluded.unknownUsefulness}`
  );
}

function formatChangeSizes(sizes) {
  return (
    `${sizes.reviews} Reviews (${sizes.files} files, ` +
    `+${sizes.additions}/-${sizes.deletions} lines)`
  );
}

function formatContext(context) {
  return (
    `requested levels ${formatCounts(context.requestedThinkingLevels)}; ` +
    `projects ${formatCounts(context.projects)}; ` +
    `deliveries ${formatCounts(context.deliveries)}; ` +
    `change sizes ${formatChangeSizes(context.changeSizes)}; ` +
    `assessing models ${formatCounts(context.assessingModels)}`
  );
}

function groupColumns(comparison) {
  return {
    role: comparison.role ?? "unknown",
    slot: comparison.slot ?? "-",
    model: comparison.modelId,
    effectiveLevel: comparison.effectiveThinkingLevel ?? "unknown",
    profile: comparison.profile ?? "(custom)",
    mode: comparison.mode,
    recovery: comparison.recovery ?? "unknown",
  };
}

function groupKey(comparison) {
  const columns = groupColumns(comparison);
  return [
    columns.model,
    columns.effectiveLevel,
    columns.profile,
    columns.mode,
    columns.recovery,
    columns.role,
    columns.slot,
  ].join(" | ");
}

function formatCauses(cohort) {
  return (
    `additional ${cohort.additional ?? "unavailable"} (blocking ${cohort.additionalBlocking ?? "unavailable"}, n=${cohort.samples}); ` +
    `${formatUsage({ cost: cohort.cost })}; cost per additional cause ${cohort.costPerAdditional ?? "unavailable"}`
  );
}

function printSelection({ changes, primaries, additional, excluded, comparisons, reminders }) {
  console.log(
    `Distinct changes: ${formatCounts(changes)}; primary decisions: ${formatCounts(primaries)}`,
  );
  console.log(`Second opinions: ${formatCounts(additional)}; excluded: ${formatCounts(excluded)}`);
  console.log(
    `Second-opinion reminders (including standalone): delivered ${reminders.delivered}; ` +
      `without delivery: ${formatCounts(reminders.withoutDelivery)}; ` +
      `submitted after delivery ${formatRate(reminders.submittedAfterDelivery)}; time left ${formatTiming(reminders.remaining)}; ` +
      `single-character summaries ${formatRate(reminders.singleCharacterSummaries)}`,
  );
  const { groups, reviewers, excludedPairs, absentSlots } = comparisons;
  console.log(
    `Distinct causes across slots: ${formatCauses(groups)}; incomplete groups ${groups.incomplete}; ` +
      `excluded pairs ${excludedPairs}; selected slots without attempts ${absentSlots}`,
  );
  for (const reviewer of reviewers) {
    console.log(
      `  Slot ${reviewer.slot} [${groupKey(reviewer)}] with slots ${reviewer.participatingSlots.join(", ")} ` +
        `against primary team [${reviewer.primaryTeam.map(groupKey).join("; ")}]: ${formatCauses(reviewer)}; ` +
        `exclusive ${reviewer.exclusive ?? "unavailable"} (blocking ${reviewer.exclusiveBlocking ?? "unavailable"}, n=${reviewer.exclusiveSamples}); ` +
        `excluded pairs ${reviewer.excludedPairs}, ${formatUsage({ cost: reviewer.excludedCost })}`,
    );
    printAssessments(reviewer.assessments);
  }
}

function printAssessments(assessments) {
  console.log(
    `Assessments: ${assessments.reported} reported; confirmed ${assessments.confirmed}, ` +
      `refuted ${assessments.refuted}, uncertain ${assessments.uncertain}, ` +
      `unverified ${assessments.unverified}, missing ${assessments.missing}; ` +
      (assessments.reused ? `reused ${assessments.reused}; ` : "") +
      `coverage ${formatRate(assessments.coverage)}, decisive ${formatRate(assessments.decisiveCoverage)}, ` +
      `confirmation rate ${formatRate(assessments.confirmationRate)}`,
  );
}

function printReport(report) {
  console.log(`Review pilot report (${formatWindow(report.scope)})\n`);
  console.log(
    `Sessions: ${report.sessions.scanned} scanned, ${report.sessions.withRecords} with records\n` +
      `Coverage: ${report.coverage.records} records (${report.coverage.invalidRecords} invalid, ` +
      `${report.coverage.duplicatesSkipped} duplicates skipped, ` +
      `${report.coverage.outsideWindow} outside window, ` +
      `${report.coverage.completionsWithoutStart} completions without start, ` +
      `${report.coverage.divergentFeedbackHistories} divergent feedback histories)\n`,
  );

  printSelection(report.selection);

  const reviews = report.reviews;
  console.log(
    `Reviews: ${reviews.starts} starts, ${reviews.completions} completions, ` +
      `${reviews.missingCompletions} missing completions; status ${formatReviewStatus(reviews.status)}; ` +
      `batch failure rate ${formatRate(reviews.failureRate)} (completed batches can contain failed or timed-out tasks); ` +
      `runtime ${formatTiming(reviews.runtimeMs)}`,
  );

  if (reviews.excludedUsageTasksWithoutCompletion !== undefined) {
    console.log(
      `Tasks with usage excluded for missing completion: ${reviews.excludedUsageTasksWithoutCompletion}`,
    );
  }

  const recovery = report.recovery;
  console.log(
    `Recovery: ${formatRate(recovery.incidence)} tasks attempted; ` +
      `outcomes ${formatOutcomes(recovery.outcomes)}; runtime ${formatTiming(recovery.runtimeMs)}`,
  );
  for (const starting of recovery.byStartingModel) {
    console.log(
      `  starting ${starting.modelId}: ${formatRate(starting.incidence)} tasks attempted; ` +
        `outcomes ${formatOutcomes(starting.outcomes)}; ` +
        `runtime ${formatTiming(starting.runtimeMs)}; attempts ${formatAttempts(starting.attempts)}`,
    );
  }

  const tasks = report.tasks;
  console.log(
    `\nTasks: ${tasks.total} total; status ${formatTaskStatus(tasks.status)}; ` +
      `outcomes ${formatOutcomes(tasks.outcomes)}; failure rate ${formatRate(tasks.failureRate)} (timeouts separate); ` +
      `failed or timed out ${tasks.status.failed + tasks.status.timeout}/${tasks.total}; ` +
      `runtime ${formatTiming(tasks.runtimeMs)}`,
  );
  if (tasks.usage) console.log(`Reviewer usage: ${formatUsage(tasks.usage)}`);
  printAssessments(tasks.assessments);
  const usefulness = tasks.usefulness;
  console.log(
    `Usefulness: ${usefulness.hits} observed relevant hits over ${usefulness.reviews} eligible Reviews; ` +
      `yield ${formatYield(usefulness.perReviewYield)}; excluded ${formatExcluded(usefulness.excludedReviews)}`,
  );
  console.log(`Context (all groups): ${formatContext(tasks.context)}\n`);

  console.log("Comparison groups:");
  if (tasks.comparisons.length === 0) {
    console.log("  none\n");
  } else {
    console.log("Tasks and runtime:");
    console.table(
      tasks.comparisons.map((group) => ({
        ...groupColumns(group.comparison),
        tasks: group.total,
        ...(group.outcomes.verification && {
          "partial verification": formatCounts(group.outcomes.verification),
        }),
        clean: group.outcomes.clean,
        findings: group.outcomes.findings,
        incomplete: group.outcomes.incomplete,
        failed: group.outcomes.failed,
        canceled: group.outcomes.canceled,
        timeout: group.outcomes.timeout,
        "failed only": formatRate(group.failureRate),
        runtime: formatTiming(group.runtimeMs),
      })),
    );
    console.log("Assessments and usefulness:");
    console.table(
      tasks.comparisons.map((group) => {
        const assessments = group.assessments;
        const usefulness = group.usefulness;
        return {
          ...groupColumns(group.comparison),
          reported: assessments.reported,
          confirmed: assessments.confirmed,
          refuted: assessments.refuted,
          uncertain: assessments.uncertain,
          unverified: assessments.unverified,
          missing: assessments.missing,
          reused: assessments.reused ?? 0,
          coverage: formatRate(assessments.coverage),
          decisive: formatRate(assessments.decisiveCoverage),
          "confirmation rate": formatRate(assessments.confirmationRate),
          hits: usefulness.hits,
          "eligible reviews": usefulness.reviews,
          yield: formatYield(usefulness.perReviewYield),
        };
      }),
    );
    for (const group of tasks.comparisons) {
      console.log(`Context [${groupKey(group.comparison)}]: ${formatContext(group.context)}`);
      if (group.usage) console.log(`  Reviewer usage: ${formatUsage(group.usage)}`);
    }
    console.log();
  }

  console.log("\nLimits:");
  for (const limit of report.limits) console.log(`- ${limit}`);
}

function helpText() {
  return `Usage: node scripts/review-pilot-report.mjs [options]

Read-only local report over saved Review pilot measurements and Finding Assessments.

  --sessions-dir <path> Session storage (default: PI_CODING_AGENT_SESSION_DIR,
                        then <PI_CODING_AGENT_DIR or ~/.pi/agent>/sessions)
  --since <date|Nd>     Only Reviews started at or after this time (e.g. 7d)
  --until <date>        Only Reviews started before this time
  --output <path>       Also write the complete JSON report
  --help                Show this help`;
}

function main() {
  const { values } = parseArgs({
    options: {
      "sessions-dir": { type: "string" },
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
  const since = parseTime(values.since, "--since");
  const until = parseTime(values.until, "--until");
  const report = readReviewPilotReport({
    sessionsDir,
    ...(since === undefined ? {} : { since }),
    ...(until === undefined ? {} : { until }),
  });
  printReport(report);
  if (values.output) writeFileSync(values.output, `${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    main();
  } catch (error) {
    console.error(`review-pilot-report: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
