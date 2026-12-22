import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sessionOf } from "./metrics.mjs";
import { parseEvidence, projectOf } from "./snapshot.mjs";
import { rulesV1, validateTheme } from "./validate-themes.mjs";

function check(condition, message = "Invalid analysis input") {
  if (!condition) throw new Error(message);
}

const string = (value) => typeof value === "string" && value.trim().length > 0;
const probability = (value) => Number.isFinite(value) && value >= 0 && value <= 1;

// Reject extra fields rather than persisting raw reports, credentials or provider responses.
function fields(value, allowed) {
  check(value && typeof value === "object" && !Array.isArray(value));
  const keys = new Set(allowed);
  check(
    Object.keys(value).every((key) => keys.has(key)),
    "Unexpected analysis field",
  );
}

function model(value) {
  fields(value, ["provider", "model"]);
  check(string(value.provider) && string(value.model));
}

function question(value, type) {
  fields(value, ["type", "instructions", "criteria"]);
  check(value.type === type && string(value.instructions));
  const labels = Object.keys(value.criteria);
  fields(value.criteria, type === "bool" ? ["true", "false"] : labels);
  check(labels.length >= 2 && labels.every(string) && Object.values(value.criteria).every(string));
  return labels;
}

function select(bytes, records, refs) {
  const selected = new Set(refs);
  const ordered = records.filter((record) => selected.has(record.ref)).map((record) => record.ref);
  check(
    Array.isArray(refs) &&
      refs.length &&
      selected.size === refs.length &&
      isDeepStrictEqual(ordered, refs),
    "Invalid report selection",
  );
  return {
    refs,
    sha256: createHash("sha256").update(bytes).update(JSON.stringify(refs)).digest("hex"),
  };
}

function themeResult(theme, records) {
  fields(theme, ["theme", "seed", "rounds", "sources"]);
  check(string(theme.theme) && string(theme.seed));
  const refs = records.map((record) => record.ref);
  for (const round of theme.rounds) {
    fields(round, ["criterion", "model", "scores", "judgments"]);
    question(round.criterion, "bool");
    model(round.model);
    fields(round.scores, refs);
    fields(round.judgments ?? {}, refs);
    check(Object.values(round.judgments ?? {}).every((value) => typeof value === "boolean"));
    for (const ref of refs) {
      if (!Object.hasOwn(round.scores, ref)) round.scores[ref] = null;
      check(round.scores[ref] === null || probability(round.scores[ref]));
    }
  }
  const audit = validateTheme(theme);
  const last = audit.at(-1);
  const result = { theme: theme.theme, eligible: refs.length, decision: last.decision, audit };
  if (last.count === undefined) return result;
  const { scores, judgments } = theme.rounds.at(-1);
  const hits = records.filter((record) => scores[record.ref] > rulesV1.threshold);
  const citation = last.reviewed
    .filter((ref) => judgments[ref] && scores[ref] > rulesV1.threshold)
    .sort((a, b) => scores[b] - scores[a] || a.localeCompare(b))[0];
  const byProject = Object.fromEntries(
    Object.entries(Object.groupBy(hits, projectOf)).map(([name, group]) => [name, group.length]),
  );
  return {
    ...result,
    count: last.count,
    sessions: new Set(hits.map(sessionOf)).size,
    byProject,
    ...(citation ? { citation } : {}),
  };
}

function choiceResult(choice, records) {
  fields(choice, ["id", "sources", "model", "criterion", "answers"]);
  check(string(choice.id));
  model(choice.model);
  const labels = question(choice.criterion, "choice");
  fields(
    choice.answers,
    records.map((r) => r.ref),
  );
  const counts = Object.fromEntries(labels.map((label) => [label, 0]));
  const failures = [];
  for (const { ref } of records) {
    const answer = choice.answers[ref];
    if (answer == null) {
      choice.answers[ref] = null;
      failures.push(ref);
      continue;
    }
    fields(answer, ["choice", "confidence", "probabilities"]);
    fields(answer.probabilities, labels);
    check(
      labels.includes(answer.choice) &&
        probability(answer.confidence) &&
        labels.every((label) => probability(answer.probabilities[label])),
    );
    counts[answer.choice]++;
  }
  return { id: choice.id, eligible: records.length, counts, failures };
}

function eligible(records, sources) {
  if (sources === undefined) return records;
  check(
    Array.isArray(sources) &&
      sources.length &&
      sources.every((source) => records.some((r) => r.source === source)),
    "Invalid producer selection",
  );
  return records.filter((r) => sources.includes(r.source));
}

/** Fill missing eligible scores and answers in place so the saved input records every failure. */
function aggregate(input, evidence, bytes) {
  fields(input, ["selection", "requested", "themes", "choices", "stopped"]);
  check(input.stopped === undefined || input.stopped === true);
  model(input.requested);
  const selection = select(bytes, evidence.records, input.selection.refs);
  check(isDeepStrictEqual(selection, input.selection), "Snapshot or selection mismatch");
  const selected = new Set(selection.refs);
  const records = evidence.records.filter((r) => selected.has(r.ref) && r.text);
  check(Array.isArray(input.themes) && Array.isArray(input.choices));
  const ids = [...input.themes.map((t) => t.theme), ...input.choices.map((c) => c.id)];
  check(ids.length || input.stopped, "No questions to analyze");
  check(!ids.length || records.length, "No selected reports with text");
  check(new Set(ids).size === ids.length, "Duplicate question ID");
  const themes = input.themes.map((theme) => themeResult(theme, eligible(records, theme.sources)));
  const choices = input.choices.map((choice) =>
    choiceResult(choice, eligible(records, choice.sources)),
  );
  const incomplete =
    input.stopped ||
    choices.some((c) => c.failures.length) ||
    themes.some((t) => ["review", "refine"].includes(t.decision) || t.audit.at(-1).failures);
  return {
    stopped: input.stopped === true,
    status: incomplete ? "incomplete" : "complete",
    coverageComplete: evidence.coverage.complete === true,
    themes,
    choices,
  };
}

function main(action, path, refs, ...extra) {
  check(
    path &&
      ["--start", "--finish", "--replay"].includes(action) &&
      !extra.length &&
      (action === "--start" || refs === undefined),
    "Usage: analysis.mjs --start <evidence> [ref,ref,...] | --finish <evidence> < input.json | --replay <evidence>",
  );
  const bytes = readFileSync(path);
  const evidence = parseEvidence(bytes.toString("utf8"));
  const file = join(dirname(path), "analysis.json");
  if (action === "--start") {
    check(
      !lstatSync(file, { throwIfNoEntry: false }),
      "analysis.json already exists; replay or use a fresh directory",
    );
    return select(bytes, evidence.records, refs?.split(",") ?? evidence.records.map((r) => r.ref));
  }
  if (action === "--finish") {
    const input = JSON.parse(readFileSync(0, "utf8"));
    const result = aggregate(input, evidence, bytes);
    writeFileSync(
      file,
      `${JSON.stringify({ schemaVersion: 1, rules: rulesV1, input, result })}\n`,
      { flag: "wx", mode: 0o600 },
    );
    return result;
  }
  const saved = JSON.parse(readFileSync(file, "utf8"));
  check(
    saved.schemaVersion === 1 && isDeepStrictEqual(saved.rules, rulesV1),
    "Unsupported analysis schema or rules",
  );
  const result = aggregate(saved.input, evidence, bytes);
  check(isDeepStrictEqual(result, saved.result), "Analysis result mismatch");
  return result;
}

try {
  process.stdout.write(`${JSON.stringify(main(...process.argv.slice(2)))}\n`);
} catch (error) {
  process.stderr.write(
    `Retrospective analysis failed: ${error instanceof SyntaxError ? "Invalid JSON" : error.message}\n`,
  );
  process.exitCode = 1;
}
