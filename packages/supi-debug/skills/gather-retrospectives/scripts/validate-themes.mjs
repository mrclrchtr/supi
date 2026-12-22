import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { isDeepStrictEqual } from "node:util";

/** Version 1 covers sampling, review decisions and the analysis aggregation rules. */
export const rulesV1 = Object.freeze({
  version: 1,
  threshold: 0.8,
  bandStart: 0.6,
  sampleLimit: 10,
});
const { threshold, bandStart, sampleLimit } = rulesV1;

/** Rank unseen refs first, with a reproducible shuffle within each group. */
function selectSample(hits, seen, key) {
  return hits
    .map((ref) => ({
      ref,
      seen: Number(seen.has(ref)),
      rank: createHash("sha256")
        .update(JSON.stringify([...key, ref]))
        .digest("hex"),
    }))
    .sort((a, b) => a.seen - b.seen || a.rank.localeCompare(b.rank))
    .slice(0, sampleLimit)
    .map((item) => item.ref);
}

function audit({ theme, seed }, { criterion, scores, judgments = {} }, previous) {
  const round = previous ? 2 : 1;
  const seen = new Set(previous?.reviewed);
  const promoted =
    previous?.borderline.filter(
      (ref) => scores[ref] > threshold && !previous.missed.includes(ref),
    ) ?? [];
  const recheck = [...(previous?.falsePositives ?? []), ...promoted];
  const refs = Object.keys(scores).sort((a, b) => a.localeCompare(b));
  const failures = refs.filter(
    (ref) => !Number.isFinite(scores[ref]) || scores[ref] < 0 || scores[ref] > 1,
  );
  if (failures.length)
    return {
      theme,
      seed,
      criterion,
      round,
      failures,
      decision: "withhold",
      reason: "incomplete classification",
    };
  const hits = refs.filter((ref) => scores[ref] > threshold);
  const borderline = refs.filter((ref) => scores[ref] >= bandStart && scores[ref] <= threshold);
  const [top] = hits.sort((a, b) => scores[b] - scores[a]);
  const sample = selectSample(hits, seen, [seed, theme, round]);
  const overlap = sample.filter((ref) => seen.has(ref));
  const required = [...new Set([...sample, ...borderline, ...recheck, ...(top ? [top] : [])])];
  const pending = required.filter((ref) => typeof judgments[ref] !== "boolean");
  const reviewed = required.filter((ref) => typeof judgments[ref] === "boolean");
  const falsePositives = required.filter(
    (ref) => scores[ref] > threshold && judgments[ref] === false,
  );
  const errors = sample.filter((ref) => judgments[ref] === false).length;
  const missed = borderline.filter((ref) => judgments[ref] === true);
  const result = {
    theme,
    seed,
    criterion,
    round,
    threshold,
    bandStart,
    pending,
    reviewed,
    overlap,
    recheck,
    ...(top ? { top } : {}),
    sample,
    sampleSize: sample.length,
    falsePositives,
    borderline,
    missed,
  };
  if (pending.length) return { ...result, decision: "review" };
  result.correct = sample.length - errors;
  if (borderline.length > hits.length)
    return {
      ...result,
      decision: previous ? "withhold" : "refine",
      reason: "more borderline reports than hits",
    };
  if (
    previous?.falsePositives.some((ref) => scores[ref] > threshold) ||
    promoted.some((ref) => !judgments[ref])
  )
    return { ...result, decision: "withhold", reason: "known false positive still counted" };
  return decideHits(result, hits.length, errors);
}

function decideHits(result, count, errors) {
  const { falsePositives, sample } = result;
  if (falsePositives.length) {
    if (result.round === 1) return { ...result, decision: "refine" };
    if (sample.length < sampleLimit || errors !== 1 || falsePositives.length > errors)
      return { ...result, decision: "withhold", reason: "failed hit review" };
    return { ...result, decision: "qualify", count };
  }
  return { ...result, decision: "report", count };
}

/** Replay the theme audit from classifier scores and independent passage judgments. */
export function validateTheme(input) {
  if (
    !input.theme ||
    !input.seed ||
    !Array.isArray(input.rounds) ||
    ![1, 2].includes(input.rounds.length)
  )
    throw new Error("Provide a theme, seed and one or two rounds");
  for (const { criterion, scores } of input.rounds) {
    if (
      !criterion ||
      !scores ||
      typeof scores !== "object" ||
      Array.isArray(scores) ||
      !Object.keys(scores).length
    )
      throw new Error("Each round needs a criterion and scores by ref");
  }
  const [first, second] = input.rounds;
  const result = audit(input, first);
  if (!second) return [result];
  if (result.decision !== "refine" || isDeepStrictEqual(first.criterion, second.criterion))
    throw new Error("Expected a requested refinement with a new criterion");
  if (
    Object.keys(first.scores).length !== Object.keys(second.scores).length ||
    Object.keys(first.scores).some((ref) => !Object.hasOwn(second.scores, ref))
  )
    throw new Error("Rerun over the same refs");
  return [result, audit(input, second, result)];
}

if (
  import.meta.main ??
  (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
) {
  const input = JSON.parse(readFileSync(0, "utf8"));
  process.stdout.write(`${JSON.stringify(validateTheme(input))}\n`);
}
