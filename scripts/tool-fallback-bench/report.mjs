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
        bashCalls: mean(ok.map((run) => run.calls?.bash ?? 0)).toFixed(1),
        bashCombinedRuns: ok.filter((run) => (run.bashCombinedCalls ?? 0) > 0).length,
        bashCombinedCalls: mean(ok.map((run) => run.bashCombinedCalls ?? 0)).toFixed(1),
        modelOnlyRuns: ok.filter((run) => (run.modelOnlyScripts ?? 0) > 0).length,
        modelOnlyScriptErrors: mean(ok.map((run) => run.modelOnlyScriptErrors ?? 0)).toFixed(1),
        scriptsAfterModelOnlyError: mean(
          ok.map((run) => run.scriptsAfterModelOnlyError ?? 0),
        ).toFixed(1),
        modelOnlyDirectCalls: mean(ok.map((run) => run.modelOnlyDirectCalls ?? 0)).toFixed(1),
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
  ["bashCalls", "`bash` calls"],
  ["bashCombinedRuns", "Runs with combined `bash` commands"],
  ["bashCombinedCalls", "`bash` calls with combined commands"],
  ["modelOnlyRuns", "Runs with scripts naming model-only tools"],
  ["modelOnlyScriptErrors", "Scripts failed on model-only tools"],
  ["scriptsAfterModelOnlyError", "Scripts after that failure"],
  ["modelOnlyDirectCalls", "Direct model-only calls"],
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

/** Count a cause once per affected run, but every failed attempt within that run. */
export function renderErrors(records) {
  const rows = new Map();
  for (const record of records) {
    const counts = { ...record.toolErrors };
    if (record.failure) counts[record.providerFailure ?? "Other run failure"] = 1;
    for (const [cause, attempts] of Object.entries(counts)) {
      const key = `${record.variant}\t${cause}`;
      const row = rows.get(key) ?? { variant: record.variant, cause, runs: 0, attempts: 0 };
      row.runs++;
      row.attempts += attempts;
      rows.set(key, row);
    }
  }
  if (!rows.size) return "";
  return markdownTable(
    [
      ["variant", "Variant"],
      ["cause", "Error cause"],
      ["runs", "Affected runs"],
      ["attempts", "Failed attempts"],
    ],
    [...rows.values()].sort(
      (a, b) => a.variant.localeCompare(b.variant) || a.cause.localeCompare(b.cause),
    ),
  );
}

/** Markdown table of aggregated rows. */
export function renderTable(rows) {
  return markdownTable(COLUMNS, rows);
}

/** Measures compared against the control, as [record field or function, column label, digits]. */
const PAIRED_MEASURES = [
  [(run) => (run.success ? 100 : 0), "Solved, points", 0],
  [(run) => run.failedCalls?.total ?? 0, "Failed calls", 1],
  [(run) => run.modelOnlyScriptErrors ?? 0, "Scripts failed on model-only tools", 1],
  [(run) => run.resultChars ?? 0, "Result chars", 0],
  [(run) => run.toolCalls, "Tool calls", 1],
  [(run) => run.bashCombinedCalls ?? 0, "`bash` calls with combined commands", 1],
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

const SCORE_COLUMNS = [
  ["task", "Task"],
  ["variant", "Variant"],
  ["runs", "Runs"],
  ["classifyRuns", "Runs that call a classifier"],
  ["scriptFirstRuns", "Runs that start with a script"],
  ["named", "Named"],
  ["precision", "Precision"],
  ["recall", "Recall"],
  ["f1", "F1 (min–max)"],
  ["difference", "F1 − control"],
];

/**
 * Rows per task and variant for the tasks that score an answer against a reference: how many
 * runs call a classifier, precision, recall, and F1, and the F1 difference to the control,
 * paired like `compareWithControl`. Runs recorded before a task had a score are measured again
 * by the caller, so they carry one as long as their session exists.
 */
export function scoreRows(records, control = "baseline") {
  const scored = records.filter((run) => !run.failure && run.score);
  const key = (run) => `${run.task}\t${run.index}`;
  const controls = new Map(
    scored.filter((run) => run.variant === control).map((run) => [key(run), run]),
  );
  const groups = new Map();
  for (const run of scored) {
    const id = `${run.task}\t${run.variant}`;
    groups.set(id, [...(groups.get(id) ?? []), run]);
  }
  return [...groups.entries()]
    .map(([id, runs]) => {
      const [task, variant] = id.split("\t");
      const f1 = runs.map((run) => run.score.f1);
      const paired = runs.filter((run) => controls.has(key(run)));
      return {
        task,
        variant,
        runs: runs.length,
        classifyRuns: runs.filter((run) => (run.classifyScripts ?? 0) > 0).length,
        scriptFirstRuns: runs.filter((run) => run.firstCallIsCodemode).length,
        named: mean(runs.map((run) => run.score.named)).toFixed(0),
        precision: mean(runs.map((run) => run.score.precision)).toFixed(2),
        recall: mean(runs.map((run) => run.score.recall)).toFixed(2),
        f1: `${mean(f1).toFixed(2)} (${Math.min(...f1).toFixed(2)}–${Math.max(...f1).toFixed(2)})`,
        difference:
          variant === control || paired.length === 0
            ? "–"
            : meanAndError(
                paired.map((run) => run.score.f1 - controls.get(key(run)).score.f1),
                2,
              ),
      };
    })
    .sort((a, b) => a.task.localeCompare(b.task) || a.variant.localeCompare(b.variant));
}

/** Markdown table of `scoreRows`. */
export function renderScores(rows, control = "baseline") {
  const columns = SCORE_COLUMNS.map(([key, label]) =>
    key === "difference" ? [key, `F1 − \`${control}\``] : [key, label],
  );
  return markdownTable(columns, rows);
}
