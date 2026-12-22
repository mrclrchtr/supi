import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const cli = fileURLToPath(
  new URL("../../skills/gather-retrospectives/scripts/analysis.mjs", import.meta.url),
);
const refs = [1, 2, 3].map((n) => `R-${String(n).padStart(16, "0")}`);
const [a, b, c] = refs;
const model = { provider: "test", model: "fixture" };
const criterion = {
  type: "bool",
  instructions: "Search noise?",
  criteria: { true: "irrelevant matches", false: "other" },
};

function fixture({ onTestFinished }) {
  const dir = mkdtempSync(join(tmpdir(), "retro-analysis-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const evidence = join(dir, "evidence.json");
  const path = join(dir, "analysis.json");
  const snapshot = {
    version: 1,
    filters: { sessionsDir: "/missing" },
    coverage: { complete: true },
    records: refs.map((ref, i) => ({
      ref,
      source: i === 2 ? "supi-review" : "supi-agent",
      status: "completed",
      timestamp: i,
      sessionFile: `/missing/${i}`,
      sessionId: i === 2 ? undefined : "shared",
      line: i + 1,
      project: i === 2 ? "other" : "widget",
      text: "PRIVATE REPORT",
    })),
  };
  writeFileSync(evidence, JSON.stringify(snapshot));
  const run = (action, input) =>
    JSON.parse(
      execFileSync(process.execPath, [cli, action, evidence], {
        env: {},
        encoding: "utf8",
        stdio: "pipe",
        input: JSON.stringify(input),
      }),
    );
  const round = {
    criterion,
    model,
    scores: { [a]: 0.99, [b]: 0.99, [c]: 0.94 },
    judgments: { [a]: true, [b]: true, [c]: true },
  };
  const input = {
    selection: run("--start"),
    requested: { provider: "test", model: "latest" },
    themes: [{ theme: "noise", seed: "audit", rounds: [round] }],
    choices: [],
  };
  return { run, input, round, path, evidence };
}

it("replays reviewed hits and citations from the two local files in a clean process", (ctx) => {
  const { run, input, path } = fixture(ctx);
  const result = run("--finish", input);
  expect(result).toMatchObject({
    status: "complete",
    themes: [
      { theme: "noise", count: 3, sessions: 2, byProject: { widget: 2, other: 1 }, citation: a },
    ],
  });
  expect(readFileSync(path, "utf8")).not.toContain("PRIVATE REPORT");
  expect(run("--replay")).toEqual(result);
});

it("counts reasons only for eligible producers and replays a refined theme", (ctx) => {
  const { run, input, round } = fixture(ctx);
  input.themes[0].sources = ["supi-agent"];
  delete round.scores[c];
  round.judgments = { [a]: false, [b]: true };
  input.themes[0].rounds.push({
    ...round,
    criterion: { ...criterion, instructions: "Search precision, not clipping?" },
    scores: { [a]: 0.02, [b]: 0.91 },
    judgments: { [a]: false, [b]: true },
  });
  const answer = { choice: "noise", confidence: 0.95, probabilities: { noise: 0.95, other: 0.05 } };
  input.choices.push({
    id: "why",
    sources: ["supi-agent"],
    model,
    criterion: {
      type: "choice",
      instructions: "Why?",
      criteria: { noise: "irrelevant matches", other: "other" },
    },
    answers: { [a]: answer, [b]: answer },
  });
  const result = run("--finish", input);
  expect(result).toMatchObject({
    status: "complete",
    themes: [{ count: 1, citation: b, audit: [{ decision: "refine" }, { decision: "report" }] }],
    choices: [{ eligible: 2, counts: { noise: 2, other: 0 } }],
  });
  expect(run("--replay")).toEqual(result);
});

it("distinguishes partial classification from incomplete snapshot coverage", (ctx) => {
  const { run, input, round } = fixture(ctx);
  delete round.scores[b];
  round.scores[c] = null;
  input.themes.push({
    theme: "pending",
    seed: "audit",
    rounds: [{ model, criterion, scores: { [a]: 1, [b]: 0, [c]: 0 } }],
  });
  expect(run("--finish", input)).toMatchObject({
    status: "incomplete",
    coverageComplete: true,
    themes: [
      { decision: "withhold", audit: [{ failures: [b, c] }] },
      { decision: "review", audit: [{ pending: [a] }] },
    ],
  });
  expect(run("--replay").themes[0]).not.toHaveProperty("count");
});

it("rejects mixed inputs, changed rules or counts, and preserves existing files", (ctx) => {
  const { run, input, path, evidence } = fixture(ctx);
  expect(() =>
    run("--finish", { ...input, selection: { ...input.selection, refs: [a, b] } }),
  ).toThrow(/selection mismatch/);
  expect(() => run("--finish", { ...input, errorMessage: "secret" })).toThrow(
    /Unexpected analysis field/,
  );
  run("--finish", input);
  const saved = JSON.parse(readFileSync(path, "utf8"));
  expect(() => run("--start")).toThrow(/analysis.json already exists/);
  expect(() => run("--finish", input)).toThrow(/EEXIST/);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(saved);
  writeFileSync(path, JSON.stringify({ ...saved, rules: { ...saved.rules, version: 2 } }));
  expect(() => run("--replay")).toThrow(/Unsupported/);
  writeFileSync(path, JSON.stringify({ ...saved, result: { ...saved.result, themes: [] } }));
  expect(() => run("--replay")).toThrow(/result mismatch/);
  writeFileSync(path, JSON.stringify(saved));
  writeFileSync(evidence, readFileSync(evidence, "utf8").replaceAll("PRIVATE", "CHANGED"));
  expect(() => run("--replay")).toThrow(/Snapshot or selection mismatch/);
});

it("replays rounds without a top hit, including refinement to zero hits", (ctx) => {
  const { run, input, round } = fixture(ctx);
  round.scores = { [a]: 0.7, [b]: 0, [c]: 0 };
  round.judgments = { [a]: false };
  input.themes[0].rounds.push({
    model,
    criterion: { ...criterion, instructions: "Search precision?" },
    scores: { [a]: 0, [b]: 0, [c]: 0 },
  });
  const result = run("--finish", input);
  expect(result.themes[0]).toMatchObject({
    count: 0,
    audit: [{ decision: "refine" }, { decision: "report" }],
  });
  expect(result.themes[0]).not.toHaveProperty("citation");
  expect(run("--replay")).toEqual(result);
});

it("marks an early stop even if every submitted question is complete", (ctx) => {
  const { run, input } = fixture(ctx);
  expect(() => run("--finish", { ...input, themes: [] })).toThrow(/No questions/);
  const result = run("--finish", { ...input, stopped: true });
  expect(result).toMatchObject({ status: "incomplete", stopped: true });
  expect(run("--replay")).toEqual(result);
});
