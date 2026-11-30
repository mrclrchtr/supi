// Tables of a benchmark report: the measures per variant and task, and the differences of each
// variant to a control, paired by task, batch, and repetition.

import { sum } from "./analyze.mjs";

const mean = (values) => (values.length === 0 ? 0 : sum(values) / values.length);
const share = (part, whole) => (whole === 0 ? "–" : `${Math.round((100 * part) / whole)}%`);
const cents = (dollars) => (100 * dollars).toFixed(2);

/**
 * 95% Wilson score interval of a proportion, in percent. It stays inside 0–100 and keeps its
 * width at 0 and n successes, where the normal approximation collapses to a point.
 */
export function wilsonInterval(successes, total) {
  if (total === 0) return null;
  const z = 1.96;
  const p = successes / total;
  const center = p + (z * z) / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  const scale = 100 / (1 + (z * z) / total);
  return [Math.round(scale * (center - margin)), Math.round(scale * (center + margin))];
}

function solvedCell(runs) {
  const solved = runs.filter((run) => run.success).length;
  const interval = wilsonInterval(solved, runs.length);
  return interval ? `${solved}/${runs.length} (${interval[0]}–${interval[1]}%)` : "–";
}

/** Aggregate run records into rows per variant and task, plus one total row per variant. */
export function aggregate(records) {
  const groups = new Map();
  const add = (key, record) => {
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  };
  for (const record of records) {
    add(`${record.variant}\t${record.task}`, record);
    add(`${record.variant}\t* ${record.kind}`, record);
    add(`${record.variant}\t* all`, record);
  }
  return [...groups.entries()]
    .map(([key, runs]) => {
      const [variant, task] = key.split("\t");
      const ok = runs.filter((run) => !run.failure);
      const viaRead = sum(ok.map((run) => run.viewedViaRead.length));
      const viaBash = sum(ok.map((run) => run.viewedViaBash.length));
      const viaTool = sum(ok.map((run) => run.changedViaTool.length));
      const viaShell = sum(ok.map((run) => run.changedViaBash.length));
      return {
        variant,
        task,
        runs: runs.length,
        failed: runs.length - ok.length,
        solved: solvedCell(ok),
        failedCalls: mean(ok.map((run) => run.failedCalls?.total ?? 0)).toFixed(1),
        resultChars: Math.round(mean(ok.map((run) => run.resultChars ?? 0))),
        maxResultChars: Math.max(0, ...ok.map((run) => run.maxResultChars ?? 0)),
        strayFileRuns: ok.filter((run) => (run.strayFiles?.length ?? 0) > 0).length,
        cost: cents(mean(ok.map((run) => run.cost))),
        readShare: share(viaRead, viaRead + viaBash),
        viewed: `${viaRead}/${viaBash}`,
        editShare: share(viaTool, viaTool + viaShell),
        changed: `${viaTool}/${viaShell}`,
        bashFallbackRuns: ok.filter(
          (run) => run.viewedViaBash.length + run.changedViaBash.length > 0,
        ).length,
        inPlaceAttemptRuns: ok.filter((run) => run.bashInPlaceAttempts > 0).length,
        codemodeRuns: ok.filter((run) => (run.codemodeCalls ?? 0) > 0).length,
        turns: mean(ok.map((run) => run.turns)).toFixed(1),
        calls: mean(ok.map((run) => run.toolCalls)).toFixed(1),
        outputTokens: Math.round(mean(ok.map((run) => run.outputTokens))),
        tokens: Math.round(mean(ok.map((run) => run.tokens))),
        seconds: mean(ok.map((run) => run.seconds)).toFixed(1),
      };
    })
    .sort((a, b) => a.task.localeCompare(b.task) || a.variant.localeCompare(b.variant));
}

const COLUMNS = [
  ["task", "Task"],
  ["variant", "Variant"],
  ["runs", "Runs"],
  ["solved", "Solved (95% interval)"],
  ["failedCalls", "Failed calls"],
  ["resultChars", "Result chars"],
  ["maxResultChars", "Largest result"],
  ["tokens", "All tokens"],
  ["cost", "Cost ¢"],
  ["seconds", "Seconds"],
  ["strayFileRuns", "Runs with stray files"],
  ["readShare", "`read` share"],
  ["viewed", "Files viewed read/bash"],
  ["editShare", "`edit` share"],
  ["changed", "Files changed tool/bash"],
  ["bashFallbackRuns", "Runs with bash fallback"],
  ["inPlaceAttemptRuns", "Runs that tried `sed -i`/`perl -i`"],
  ["codemodeRuns", "Runs with codemode"],
  ["turns", "Turns"],
  ["calls", "Tool calls"],
  ["outputTokens", "Output tokens"],
];

function markdownTable(columns, rows) {
  const header = `| ${columns.map(([, label]) => label).join(" | ")} |`;
  const rule = `| ${columns.map(() => "---").join(" | ")} |`;
  const body = rows.map((row) => `| ${columns.map(([key]) => row[key]).join(" | ")} |`);
  return [header, rule, ...body].join("\n");
}

/** Markdown table of aggregated rows. */
export function renderTable(rows) {
  return markdownTable(COLUMNS, rows);
}

/** Measures compared against the control, as [record field or function, column label, digits]. */
const PAIRED_MEASURES = [
  [(run) => (run.success ? 100 : 0), "Solved, points", 0],
  [(run) => run.failedCalls?.total ?? 0, "Failed calls", 1],
  [(run) => run.resultChars ?? 0, "Result chars", 0],
  [(run) => run.toolCalls, "Tool calls", 1],
  [(run) => run.outputTokens, "Output tokens", 0],
  [(run) => run.tokens, "All tokens", 0],
  [(run) => 100 * run.cost, "Cost ¢", 2],
  [(run) => run.seconds, "Seconds", 1],
];

/** Mean and standard error of paired differences. */
function meanAndError(differences, digits) {
  const average = mean(differences);
  if (differences.length < 2) return average.toFixed(digits);
  const variance =
    sum(differences.map((value) => (value - average) ** 2)) / (differences.length - 1);
  const sign = average > 0 ? "+" : "";
  return `${sign}${average.toFixed(digits)} ± ${Math.sqrt(variance / differences.length).toFixed(digits)}`;
}

/**
 * Differences of each variant to the control, paired by task and run index.
 * A run index names one batch and one repetition, so both runs of a pair saw the same task on
 * the same day at the same prices; cost and seconds are not comparable across batches.
 * Pairing removes the difference between tasks from the error (arXiv 2411.00640, section 4.2).
 */
export function compareWithControl(records, control = "baseline") {
  const key = (run) => `${run.task}\t${run.index}`;
  const ok = records.filter((run) => !run.failure);
  const controls = new Map(
    ok.filter((run) => run.variant === control).map((run) => [key(run), run]),
  );
  const variants = [...new Set(ok.map((run) => run.variant))].filter((id) => id !== control);
  return variants
    .sort((a, b) => a.localeCompare(b))
    .map((variant) => {
      const pairs = ok
        .filter((run) => run.variant === variant && controls.has(key(run)))
        .map((run) => [run, controls.get(key(run))]);
      const row = { variant, pairs: pairs.length };
      for (const [value, label, digits] of PAIRED_MEASURES) {
        row[label] =
          pairs.length === 0
            ? "–"
            : meanAndError(
                pairs.map(([run, base]) => value(run) - value(base)),
                digits,
              );
      }
      return row;
    });
}

/** Markdown table of `compareWithControl` rows: mean difference ± standard error. */
export function renderComparison(rows, control = "baseline") {
  const columns = [
    ["variant", `Variant − \`${control}\``],
    ["pairs", "Pairs"],
    ...PAIRED_MEASURES.map(([, label]) => [label, label]),
  ];
  return markdownTable(columns, rows);
}
