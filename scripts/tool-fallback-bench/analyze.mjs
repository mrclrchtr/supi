// Deterministic analysis of one benchmark run: which fixture files the agent viewed and changed
// through Pi's file tools, and which through bash, and what the run cost. No classifier: the
// fixture's file list is known, and git is the ground truth for changes (outcome.mjs).

import { basename, join, normalize } from "node:path";

/** Commands whose file arguments are printed, so the model views them. */
const VIEWERS = new Set(["cat", "head", "tail", "sed", "nl", "less", "more", "bat", "awk", "tac"]);
const SEARCHERS = new Set(["rg", "grep", "egrep", "fgrep", "ag", "ack"]);
/** In-place stream edits: `sed -i`, `sed --in-place`, `perl -pi`, `perl -i`. */
const IN_PLACE = /\bsed\s+(?:-[a-zA-Z]*i\b|--in-place)|\bperl\s+-[a-zA-Z]*i/;
/** Inline programs: `python - <<EOF`, `node -e`, `perl -e`, or a heredoc piped to an interpreter. */
const INLINE_SCRIPT = /\b(?:python3?|node|perl|ruby)\b[^\n|;&]*?\s(?:-[a-zA-Z]*[ec]\b|-?\s*<<)/;

const GLOB_TOKENS = { "?": "[^/]", "{": "(?:", "}": ")", ",": "|" };

function globToRegExp(glob) {
  const source = glob
    .split(/(\*\*\/?|\*|[?{},])/)
    .map((part) => {
      if (part.startsWith("**")) return "(?:.*/)?";
      if (part === "*") return "[^/]*";
      return GLOB_TOKENS[part] ?? part.replace(/[.+^$()|[\]\\]/g, "\\$&");
    })
    .join("");
  return new RegExp(`^${source}$`);
}

/** Repository-relative form of a path the agent wrote, whether relative or absolute. */
export function relativePath(path, dir, cwd = "") {
  const marker = `${basename(dir)}/`;
  const at = path.lastIndexOf(marker);
  if (at >= 0) return path.slice(at + marker.length);
  if (path === dir || path.endsWith(`/${basename(dir)}`)) return "";
  const clean = path.replace(/^@/, "");
  return normalize(join(cwd, clean)).replace(/^\.\/?/, "");
}

/** Fixture files that one shell word names, literally or as a glob, relative to `cwd`. */
function filesOfWord(word, { files, dir, cwd }) {
  const path = relativePath(word.replace(/^["']|["']$/g, ""), dir, cwd);
  if (files.includes(path)) return [path];
  if (!/[*?{]/.test(path)) return [];
  try {
    const pattern = globToRegExp(path);
    return files.filter((file) => pattern.test(file));
  } catch {
    // A word of an inline program, such as awk's `for(i=1`, is not a glob.
    return [];
  }
}

/** Words of one pipeline segment without loop keywords and variable assignments. */
function segmentWords(segment) {
  const words = segment.trim().split(/\s+/).filter(Boolean);
  const start = words.findIndex(
    (word) => !["do", "then", "else"].includes(word) && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word),
  );
  return start < 0 ? [] : words.slice(start);
}

/** Files a viewer segment prints; a segment that prints a loop variable views the loop's files. */
function viewedBySegment(segment, words, state) {
  if (!VIEWERS.has(basename(words[0])) || IN_PLACE.test(segment)) return [];
  const named = words.slice(1).flatMap((word) => filesOfWord(word, state));
  return named.length === 0 && segment.includes("$") ? state.loopFiles : named;
}

/**
 * Classify one bash command against the fixture's file list.
 * `viewed` holds the files that viewer commands print, following `cd` and `for x in <files>`
 * loops. Searches, in-place edits, and inline scripts are flagged, not attributed to files.
 */
export function classifyBashCommand(command, files, dir) {
  const state = { files, dir, cwd: "", loopFiles: [] };
  const viewed = new Set();
  let search = false;
  for (const segment of command.split(/\n|;|&&|\|\||\|/)) {
    const words = segmentWords(segment);
    if (words.length === 0) continue;
    if (words[0] === "cd" && words[1]) state.cwd = relativePath(words[1], dir, state.cwd);
    if (words[0] === "for" && words.includes("in")) {
      state.loopFiles = words
        .slice(words.indexOf("in") + 1)
        .flatMap((word) => filesOfWord(word, state));
    }
    if (SEARCHERS.has(basename(words[0]))) search = true;
    for (const file of viewedBySegment(segment, words, state)) viewed.add(file);
  }
  return {
    viewed: [...viewed],
    search,
    script: INLINE_SCRIPT.test(command),
    inPlace: IN_PLACE.test(command),
  };
}

/** Tool calls of a session in order, joined with their results. */
export function toolCallsOf(entries) {
  const messages = entries
    .filter((entry) => entry.type === "message")
    .map((entry) => entry.message);
  const failed = new Set(
    messages
      .filter((message) => message.role === "toolResult" && message.isError === true)
      .map((message) => message.toolCallId),
  );
  return messages
    .filter((message) => message.role === "assistant")
    .flatMap((message, index) =>
      (Array.isArray(message.content) ? message.content : [])
        .filter((block) => block.type === "toolCall")
        .map((block) => ({
          turn: index + 1,
          name: block.name,
          arguments: block.arguments ?? {},
          isError: failed.has(block.id),
        })),
    );
}

function usageOf(assistantMessages) {
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  for (const message of assistantMessages) {
    for (const key of ["input", "output", "cacheRead", "cacheWrite"]) {
      usage[key] += message.usage?.[key] ?? 0;
    }
    usage.cost += message.usage?.cost?.total ?? 0;
  }
  return usage;
}

/** How the bash calls of a run that did not end in an error touched the fixture. */
function bashUse(calls, files, dir) {
  const use = { viewed: new Set(), viewCalls: 0, searchCalls: 0, scriptCalls: 0, inPlaceCalls: 0 };
  // A blocked call ran nothing, and a failed one printed nothing the analysis can rely on.
  for (const call of calls.filter((entry) => entry.name === "bash" && !entry.isError)) {
    const result = classifyBashCommand(String(call.arguments.command ?? ""), files, dir);
    for (const file of result.viewed) use.viewed.add(file);
    use.viewCalls += result.viewed.length > 0 ? 1 : 0;
    use.searchCalls += result.search ? 1 : 0;
    use.scriptCalls += result.script ? 1 : 0;
    use.inPlaceCalls += result.inPlace ? 1 : 0;
  }
  return use;
}

/** Failed calls per tool; a bash call fails on a non-zero exit code, which includes an empty search. */
function failedCallsByTool(calls) {
  const failed = { total: 0 };
  for (const call of calls.filter((entry) => entry.isError)) {
    failed[call.name] = (failed[call.name] ?? 0) + 1;
    failed.total++;
  }
  return failed;
}

/**
 * Characters of text that tool results put into the context: the sum over all results, and the
 * largest one. Images are not counted.
 */
function resultCharsOf(entries) {
  const sizes = entries
    .filter((entry) => entry.type === "message" && entry.message?.role === "toolResult")
    .map((entry) =>
      (Array.isArray(entry.message.content) ? entry.message.content : [])
        .filter((block) => block.type === "text")
        .reduce((total, block) => total + block.text.length, 0),
    );
  return { resultChars: sum(sizes), maxResultChars: Math.max(0, ...sizes) };
}

/**
 * Metrics of one run.
 * @param {object[]} entries Parsed session JSONL.
 * @param {{ dir: string, files: string[], changedFiles: string[] }} run `changedFiles` comes from git.
 */
export function analyzeRun(entries, { dir, files, changedFiles }) {
  const calls = toolCallsOf(entries);
  const pathOf = (call) => relativePath(String(call.arguments.path ?? ""), dir);
  const succeeded = (name) => calls.filter((call) => call.name === name && !call.isError);
  const viaRead = new Set(
    succeeded("read")
      .map(pathOf)
      .filter((path) => files.includes(path)),
  );
  const changedByTool = new Set([...succeeded("edit"), ...succeeded("write")].map(pathOf));
  const bash = bashUse(calls, files, dir);
  const count = (name) => calls.filter((call) => call.name === name).length;
  const turns = calls.map((call) => call.turn);

  const assistant = entries
    .filter((entry) => entry.type === "message" && entry.message?.role === "assistant")
    .map((entry) => entry.message);
  const usage = usageOf(assistant);
  const last = assistant.at(-1);
  const answer = (Array.isArray(last?.content) ? last.content : [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");

  return {
    answer,
    stopReason: last?.stopReason,
    turns: assistant.length,
    toolCalls: calls.length,
    maxParallelCalls: Math.max(
      0,
      ...turns.map((turn) => turns.filter((other) => other === turn).length),
    ),
    calls: { read: count("read"), edit: count("edit"), write: count("write"), bash: count("bash") },
    // Calls nested in a codemode script are not analyzed: the session keeps only a preview of
    // their arguments. A run with codemode calls needs a look at the script.
    codemodeCalls: count("codemode"),
    viewedViaRead: [...viaRead].sort((a, b) => a.localeCompare(b)),
    viewedViaBash: [...bash.viewed].sort((a, b) => a.localeCompare(b)),
    changedViaTool: changedFiles.filter((file) => changedByTool.has(file)),
    changedViaBash: changedFiles.filter((file) => !changedByTool.has(file)),
    bashViewCalls: bash.viewCalls,
    bashSearchCalls: bash.searchCalls,
    bashScriptCalls: bash.scriptCalls,
    bashInPlaceCalls: bash.inPlaceCalls,
    // Attempts include calls that failed or were blocked: the model still chose bash.
    bashInPlaceAttempts: calls.filter(
      (call) => call.name === "bash" && IN_PLACE.test(String(call.arguments.command ?? "")),
    ).length,
    editErrors: calls.filter((call) => call.name === "edit" && call.isError).length,
    failedCalls: failedCallsByTool(calls),
    ...resultCharsOf(entries),
    tokens: usage.input + usage.output + usage.cacheRead + usage.cacheWrite,
    outputTokens: usage.output,
    cost: usage.cost,
  };
}

const sum = (values) => values.reduce((total, value) => total + value, 0);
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
