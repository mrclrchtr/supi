/**
 * Parse the Tool Selection lines that retrospective prompts ask for (`buildToolSelectionPrompt`
 * in `@mrclrchtr/supi-core/debug`): `- <family> | <question> | <tool> | <code> | <note>` or
 * `- <family> | No such moment.`. Keep the families and codes in sync with that module.
 */

export const TOOL_SELECTION_FAMILIES = Object.freeze(["code_*", "codemode"]);
export const TOOL_SELECTION_CODES = Object.freeze([
  "not-considered",
  "rule-not-followed",
  "guidance-mismatch",
  "other-tool-preferred",
  "prior-result",
  "unknown",
  "faulty-result",
  "rechecked",
]);

/** Initialize the existing display counters or the full snapshot breakdown. */
export function emptySelection(detailed = true) {
  return {
    reports: { parsed: 0, invalid: 0, missing: 0, ...(detailed ? { noText: 0, unknown: 0 } : {}) },
    invalidLines: 0,
    ...(detailed ? { moments: 0, reportsWithMoments: 0, runsWithMoments: 0 } : {}),
    families: Object.fromEntries(
      TOOL_SELECTION_FAMILIES.map((family) => [
        family,
        { codes: Object.create(null), noMoment: 0, ...(detailed ? momentCounts() : {}) },
      ]),
    ),
  };
}

function momentCounts() {
  return { moments: 0, reports: 0, runs: 0 };
}

/** Count each moment, but credit a report only once per family and code. */
export function countSelection(entry, record, isRun) {
  const parsed = record.toolSelection;
  if (!parsed) {
    entry.reports[typeof record.text === "string" ? "unknown" : "noText"]++;
    return;
  }
  entry.reports[parsed.status]++;
  entry.invalidLines += parsed.invalidLines;
  const detailed = "runsWithMoments" in entry;
  if (detailed && parsed.moments.length) {
    entry.moments += parsed.moments.length;
    entry.reportsWithMoments++;
    if (isRun) entry.runsWithMoments++;
  }
  for (const family of new Set(parsed.noMoment)) entry.families[family].noMoment++;
  countMoments(entry, parsed, detailed, isRun);
}

function countMoments(entry, parsed, detailed, isRun) {
  const seen = new Set();
  for (const { family, code } of parsed.moments) {
    const group = entry.families[family];
    if (!detailed) {
      group.codes[code] = (group.codes[code] ?? 0) + 1;
      continue;
    }
    group.codes[code] ??= momentCounts();
    for (const counts of [group, group.codes[code]]) {
      counts.moments++;
      if (seen.has(counts)) continue;
      seen.add(counts);
      counts.reports++;
      if (isRun) counts.runs++;
    }
  }
}

const LINE = /^\s*[-*]\s*`?(code_\*|codemode)`?\s*\|(.*)$/;
const NO_MOMENT = /^no such moment\.?$/i;
const field = (value) => value.trim().replace(/^`(.*)`$/, "$1");

/**
 * Return `{ status, moments, noMoment, invalidLines }`. `status` is `parsed` when at least one
 * line is valid, `invalid` when only malformed lines were found, and `missing` when the text has
 * no Tool Selection line, as in reports from older prompts or runs without these tools.
 */
export function parseToolSelection(text) {
  const moments = [];
  const noMoment = [];
  let invalidLines = 0;
  for (const line of typeof text === "string" ? text.split(/\r?\n/) : []) {
    const parsed = parseLine(line);
    if (parsed === null) continue;
    if (parsed === INVALID) invalidLines++;
    else if (parsed.noMoment) noMoment.push(parsed.family);
    else moments.push(parsed);
  }
  const valid = moments.length + noMoment.length;
  const status = valid > 0 ? "parsed" : invalidLines > 0 ? "invalid" : "missing";
  return { status, moments, noMoment, invalidLines };
}

const INVALID = Symbol("invalid");

// Return null for a line that is not a Tool Selection line, INVALID for a malformed one.
function parseLine(line) {
  const match = LINE.exec(line);
  if (!match) return null;
  const family = match[1];
  const fields = match[2].split("|").map(field);
  if (fields.length === 1 && NO_MOMENT.test(fields[0])) return { family, noMoment: true };
  const [question, tool, code, ...rest] = fields;
  if (!question || !tool || !TOOL_SELECTION_CODES.includes(code)) return INVALID;
  const note = rest.join(" | ");
  return { family, question, tool, code, ...(note ? { note } : {}) };
}
