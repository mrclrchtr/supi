import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { validateTheme } from "../../skills/gather-retrospectives/scripts/validate-themes.mjs";

const base = { theme: "search", seed: "audit" };
const first = {
  criterion: "Noisy search",
  scores: { search: 0.99, clipped: 0.94, lower: 0.6, upper: 0.8 },
  judgments: { search: true, clipped: false, lower: true, upper: false },
};

it("refines after a confident false positive despite a correct top citation", () => {
  const [result] = validateTheme({ ...base, rounds: [first] });
  expect(result).toMatchObject({
    decision: "refine",
    top: "search",
    sampleSize: 2,
    falsePositives: ["clipped"],
    borderline: ["lower", "upper"],
    missed: ["lower"],
  });
  expect(new Set(result.sample)).toEqual(new Set(["clipped", "search"]));
});

it("reserves fresh hits for the rerun and rechecks the old error outside the sample", () => {
  const scores = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`r${i}`, 0.9]));
  const round = { criterion: "Noisy search", scores };
  const [plan] = validateTheme({ ...base, rounds: [round] });
  expect(plan.decision).toBe("review");
  expect(plan.sample).toHaveLength(10);
  const reversed = Object.fromEntries(Object.entries(scores).reverse());
  expect(validateTheme({ ...base, rounds: [{ ...round, scores: reversed }] })).toEqual([plan]);
  const error = plan.sample.find((ref) => ref !== plan.top);
  const judgments = Object.fromEntries(plan.pending.map((ref) => [ref, ref !== error]));
  const [, next] = validateTheme({
    ...base,
    rounds: [
      { ...round, judgments },
      {
        criterion: "Irrelevant search matches",
        scores: { ...scores, [error]: 0.1 },
      },
    ],
  });
  expect(next.sample).toHaveLength(10);
  expect(next.sample.every((ref) => !plan.pending.includes(ref))).toBe(true);
  expect(next.recheck).toEqual([error]);
  expect(next.pending).toContain(error);
});

it.each([
  [10, 0, "report"],
  [10, 1, "qualify"],
  [10, 2, "withhold"],
  [3, 1, "withhold"],
])("decides a rerun with %i hits and %i new errors", (size, errors, decision) => {
  const refs = Array.from({ length: size }, (_, i) => `search${i}`);
  const hits = Object.fromEntries(refs.map((ref) => [ref, 0.96]));
  const judgments = Object.fromEntries(refs.map((ref, i) => [ref, i < size - errors]));
  const rounds = [
    {
      ...first,
      scores: { ...hits, clipped: 0.99 },
      judgments: { ...Object.fromEntries(refs.map((ref) => [ref, true])), clipped: false },
    },
    {
      criterion: "Irrelevant matches",
      scores: { ...hits, clipped: 0.1 },
      judgments: { ...judgments, clipped: false },
    },
  ];
  const [, result] = validateTheme({ ...base, rounds });
  expect(result.decision).toBe(decision);
  expect(result.correct).toBe(size - errors);
  expect(new Set(result.sample).size).toBe(size);
  expect(result.count).toBe(decision === "withhold" ? undefined : size);
});

it("withholds even 9/10 when the refined criterion repeats a known mistake", () => {
  const scores = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`r${i}`, 0.94]));
  const judgments = Object.fromEntries(Object.keys(scores).map((ref) => [ref, ref !== "r3"]));
  const round = { criterion: "Noisy search", scores, judgments };
  const [, result] = validateTheme({
    ...base,
    rounds: [round, { ...round, criterion: "Irrelevant matches" }],
  });
  expect(result).toMatchObject({ decision: "withhold", correct: 9, recheck: ["r3"] });
});

it("does not publish a partial classification or silently drop a ref on rerun", () => {
  const failed = { ...first, scores: { ...first.scores, clipped: null } };
  expect(validateTheme({ ...base, rounds: [failed] })[0]).toMatchObject({
    decision: "withhold",
    failures: ["clipped"],
  });
  const partial = {
    criterion: "Irrelevant matches",
    scores: { search: 0.99 },
    judgments: { search: true },
  };
  expect(() => validateTheme({ ...base, rounds: [first, partial] })).toThrow(/same refs/);
});

it("runs the skill's fixed example through the CLI without live inference", () => {
  const skill = new URL("../../skills/gather-retrospectives/", import.meta.url);
  const fixture = JSON.parse(readFileSync(new URL("evals/files/noisy-search.json", skill), "utf8"));
  const [a, b] = fixture.rounds;
  a.judgments = { A: true, B: false, C: true, E: false, G: false };
  b.judgments = { A: true, B: false, C: true };
  const stdout = execFileSync(
    process.execPath,
    [fileURLToPath(new URL("scripts/validate-themes.mjs", skill))],
    { input: JSON.stringify(fixture), encoding: "utf8" },
  );
  expect(JSON.parse(stdout)).toMatchObject([
    { decision: "refine", falsePositives: ["B"] },
    { decision: "report", count: 2 },
  ]);
});

it("keeps missed borderline reports separate but refines when the band dominates", () => {
  const clean = { ...first, judgments: { ...first.judgments, clipped: true } };
  expect(validateTheme({ ...base, rounds: [clean] })[0]).toMatchObject({
    decision: "report",
    count: 2,
    missed: ["lower"],
  });
  const broad = { ...clean, scores: { ...clean.scores, clipped: 0.1 } };
  expect(validateTheme({ ...base, rounds: [broad] })[0]).toMatchObject({
    decision: "refine",
    falsePositives: [],
  });
});

it("rechecks a rejected borderline ref promoted above threshold outside the fresh sample", () => {
  const unseen = Array.from({ length: 12 }, (_, i) => `new${i}`);
  const scores = Object.fromEntries(unseen.map((ref) => [ref, 0.1]));
  const hits = Object.fromEntries(unseen.map((ref) => [ref, 0.99]));
  const initial = {
    criterion: "search",
    scores: { ...scores, git: 0.7 },
    judgments: { git: false },
  };
  const next = {
    criterion: "irrelevant matches",
    scores: { ...hits, git: 0.91 },
    judgments: Object.fromEntries(unseen.map((ref) => [ref, true])),
  };
  const run = () => validateTheme({ ...base, rounds: [initial, next] })[1];
  expect(run()).toMatchObject({ decision: "review", pending: ["git"] });
  next.judgments.git = false;
  expect(run().decision).toBe("withhold");
});
