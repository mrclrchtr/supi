import { summarize } from "./review-benchmark.mjs";

function distribution(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  return {
    observed: n,
    missing: values.length - n,
    median: n ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2 : null,
    total: n ? sorted.reduce((sum, value) => sum + value, 0) : null,
  };
}

function index(items, key) {
  const result = new Map();
  for (const item of items) {
    const id = item[key];
    if (typeof id !== "string" || !id.trim() || result.has(id)) {
      throw new Error(`Missing or duplicate ${key}: ${id}`);
    }
    result.set(id, item);
  }
  return result;
}

function expectedDecision({ strategy, expected }) {
  if (strategy === "verify" && expected.escalate) return "full_review_required";
  if (expected.defects.length) return "issues";
  return strategy === "verify" ? "verified" : "pass";
}

function quality(row, assessment, alternative = "verify") {
  const { runId, expected, outcome } = row;
  if (
    !row.pairId ||
    !row.scenario ||
    !row.status ||
    !["initial", "follow-up"].includes(row.phase) ||
    !["initial", alternative, "continue"].includes(row.strategy) ||
    !Array.isArray(expected?.defects) ||
    typeof expected.escalate !== "boolean"
  ) {
    throw new Error(`Invalid run: ${runId}`);
  }
  const findings = index(row.findings ?? [], "reference");
  const completed = row.status === "completed";
  const verify =
    row.strategy === "verify" &&
    completed &&
    ["verified", "issues", "incomplete", "full_review_required"].includes(outcome);
  const escalated = verify ? outcome === "full_review_required" : null;
  const decision = outcome ?? row.verdict ?? null;
  const result = {
    runId,
    decision,
    expectedDecision: expectedDecision(row),
    correctDecision: completed && decision ? decision === expectedDecision(row) : null,
    missedBlockers: null,
    missedDefects: null,
    falsePositives: null,
    unassessedFindings: findings.size,
    unverifiedPredecessors: row.unverified ?? [],
    reconciliation: null,
    escalated,
    expectedEscalation: row.strategy === "verify" ? expected.escalate : null,
    correctEscalation: verify ? escalated === expected.escalate : null,
  };
  if (!assessment) return result;
  if (
    !completed ||
    assessment.complete !== true ||
    !["correct", "incorrect"].includes(assessment.reconciliation)
  ) {
    throw new Error(`Invalid assessment for ${runId}`);
  }
  return { ...result, ...scoreFindings(row, findings, assessment) };
}

function scoreFindings({ runId, expected }, findings, assessment) {
  const labels = index(assessment.findings, "reference");
  const detected = new Set();
  const blocking = new Set();
  let falsePositives = 0;
  for (const { reference, defects, classification } of labels.values()) {
    if (
      !findings.has(reference) ||
      !["confirmed", "false-positive", "other"].includes(classification) ||
      !Array.isArray(defects) ||
      defects.some((defect) => !expected.defects.includes(defect)) ||
      (classification !== "confirmed" && defects.length)
    ) {
      throw new Error(`Invalid finding assessment for ${runId}: ${reference}`);
    }
    if (classification === "false-positive") falsePositives++;
    for (const defect of defects) {
      detected.add(defect);
      if (findings.get(reference).blocksAcceptance) blocking.add(defect);
    }
  }
  if (labels.size !== findings.size) throw new Error(`Incomplete finding assessments for ${runId}`);
  return {
    missedBlockers: expected.defects.filter((defect) => !blocking.has(defect)),
    missedDefects: expected.defects.filter((defect) => !detected.has(defect)),
    falsePositives,
    unassessedFindings: 0,
    reconciliation: assessment.reconciliation,
  };
}

function usageSummary(rows) {
  const summary = summarize(rows, distribution);
  summary.modelId = rows[0].model ?? summary.modelId;
  summary.thinking = rows[0].settings?.reviewerThinkingLevel ?? summary.thinking;
  for (const field of ["input", "output", "cacheRead", "cacheWrite", "tokens", "cost"]) {
    summary[field].ambiguous = rows.filter((row) => row.ambiguous?.includes(field)).length;
  }
  return summary;
}

function phaseSummary(rows, scores) {
  const { scenario, phase, strategy } = rows[0];
  const results = rows.map(({ runId }) => scores.get(runId));
  return {
    scenario,
    phase,
    strategy,
    ...usageSummary(rows),
    blocked: rows.filter((row) => row.status === "blocked").length,
    missedBlockers: distribution(results.map((score) => score.missedBlockers?.length)),
    first: rows.filter((row) => row.order === 0).length,
    unverifiedPredecessors: results.reduce(
      (n, score) => n + score.unverifiedPredecessors.length,
      0,
    ),
    callerBytes: distribution(rows.map((row) => row.callerBytes)),
    providerRetries: distribution(rows.map((row) => row.providerRetries)),
    escalationCost: distribution(rows.map((row) => row.escalationCost)),
    failures: rows
      .filter((row) => row.status !== "completed")
      .map(({ runId, status, failureCode }) => ({ runId, status, failureCode })),
    misses: distribution(results.map((result) => result.missedDefects?.length)),
    falsePositives: distribution(results.map((result) => result.falsePositives)),
    unassessedFindings: results.reduce((sum, result) => sum + result.unassessedFindings, 0),
    incorrectReconciliation: distribution(
      results.map(({ reconciliation }) =>
        reconciliation === null ? null : Number(reconciliation === "incorrect"),
      ),
    ),
    incorrectEscalation:
      strategy === "verify"
        ? distribution(
            results.map(({ correctEscalation }) =>
              correctEscalation === null ? null : Number(!correctEscalation),
            ),
          )
        : null,
  };
}

// Compare like-for-like observations only, including for the two strategy medians.
function pairedMetrics(pairs) {
  const metrics = {};
  for (const field of [
    "durationMs",
    "callerBytes",
    "toolCalls",
    "input",
    "output",
    "cacheRead",
    "cacheWrite",
    "tokens",
    "tokensWithoutCacheReads",
    "cost",
    "retries",
    "providerRetries",
  ]) {
    const matched = pairs.filter(
      (pair) => Number.isFinite(pair.verify[field]) && Number.isFinite(pair.continue[field]),
    );
    metrics[field] = {
      observed: matched.length,
      ambiguous: pairs.filter(
        (pair) =>
          pair.verify.ambiguous?.includes(field) || pair.continue.ambiguous?.includes(field),
      ).length,
      missing: pairs.length - matched.length,
      verify: distribution(matched.map((pair) => pair.verify[field])).median,
      continue: distribution(matched.map((pair) => pair.continue[field])).median,
      verifyMinusContinue: distribution(
        matched.map((pair) => pair.verify[field] - pair.continue[field]),
      ).median,
    };
  }
  return metrics;
}

function exclusion(row, runs, scores) {
  if (!row) return "missing follow-up";
  if (row.status !== "completed") return row.failureCode ?? row.status;
  if (row.outcome === "incomplete" || row.verdict === "incomplete") return "incomplete";
  return ancestorExclusion(row, runs, scores);
}

function ancestorExclusion(row, runs, scores) {
  const seen = new Set();
  while (row.phase !== "initial") {
    if (seen.has(row.runId)) throw new Error(`Cyclic ancestry: ${row.runId}`);
    seen.add(row.runId);
    row = runs.get(row.parentRunId);
    if (!row) return "missing ancestor";
    if (row.status !== "completed") return `failed ancestor: ${row.runId}`;
    const score = scores.get(row.runId);
    if (!score.missedDefects) return `unassessed ancestor: ${row.runId}`;
    if (score.missedDefects.length || score.reconciliation === "incorrect")
      return `invalid ancestor: ${row.runId}`;
  }
  return null;
}

/** Join human labels by run and finding, keeping raw phase costs separate from comparable follow-ups. */
export function summarizePairs(rows, assessments = []) {
  if (!rows.length || rows.some((row) => row.batchId !== rows[0].batchId))
    throw new Error("Expected one nonempty batch");
  const runs = index(rows, "runId");
  const labels = index(assessments, "runId");
  for (const id of labels.keys())
    if (!runs.has(id)) throw new Error(`Unknown assessment runId: ${id}`);
  const scores = new Map(rows.map((row) => [row.runId, quality(row, labels.get(row.runId))]));
  const phases = Map.groupBy(
    rows,
    ({ scenario, phase, strategy, model, modelId, settings, thinking }) =>
      JSON.stringify([
        scenario,
        phase,
        strategy,
        model ?? modelId,
        settings?.reviewerThinkingLevel ?? thinking,
      ]),
  );
  return {
    planned: rows[0].planned,
    recorded: rows.length,
    missingRows: rows[0].planned === undefined ? null : rows[0].planned - rows.length,
    quality: [...scores.values()],
    phases: [...phases.values()].map((group) => phaseSummary(group, scores)),
    scenarios: compare(rows, runs, scores),
  };
}

/** Full reassessments only. Keep both measurements visible even for excluded pairs. */
export function summarizeRetention(rows, assessments = []) {
  const runs = index(rows, "runId");
  const grades = index(assessments, "runId");
  for (const id of grades.keys()) if (!runs.has(id)) throw new Error(`Unknown run: ${id}`);
  function record(row) {
    if (!row) return null;
    const grade = grades.get(row.runId);
    const score = quality(row, grade, "fresh");
    const {
      runId,
      status,
      failureCode,
      order,
      argumentBytes,
      requests,
      input,
      output,
      cacheRead,
      cacheWrite,
      cost,
      durationMs,
    } = row;
    return {
      runId,
      status,
      failureCode,
      order,
      argumentBytes,
      requests,
      input,
      output,
      cacheRead,
      cacheWrite,
      cost,
      durationMs,
      quality: {
        ...score,
        decisionPreserved: grade?.decisionPreserved ?? null,
        dependencyExamined: grade?.dependencyExamined ?? null,
      },
    };
  }
  const initial = rows.filter((row) => row.strategy === "initial").map(record);
  const pairs = [];
  for (const [pairId, members] of Map.groupBy(
    rows.filter((row) => row.strategy !== "initial"),
    (row) => row.pairId,
  )) {
    const arms = index(members, "strategy");
    const fresh = arms.get("fresh");
    const full = arms.get("continue");
    const { axis, scenario, parentRunId, target, modelId, thinking } = members[0];
    const parent = runs.get(parentRunId);
    const matched =
      parent?.strategy === "initial" &&
      [parent, fresh, full].every(
        (row) =>
          row?.status === "completed" &&
          ["pass", "issues"].includes(row.verdict) &&
          row.axis === axis &&
          row.modelId === modelId &&
          row.thinking === thinking &&
          row.target.from === target.from &&
          !row.unverified?.length,
      ) &&
      members.every(
        (row) =>
          row.parentRunId === parentRunId &&
          row.scenario === scenario &&
          row.target.to === target.to,
      );
    pairs.push({
      pairId,
      axis,
      scenario,
      parentRunId,
      target,
      modelId,
      thinking,
      matched,
      fresh: record(fresh),
      continue: record(full),
    });
  }
  return { initial, pairs };
}

function compare(rows, runs, scores) {
  const followUps = rows.filter((row) => row.phase === "follow-up");
  const scenarios = [];
  for (const [scenario, group] of Map.groupBy(followUps, (row) => row.scenario)) {
    const comparable = [];
    const excluded = [];
    for (const [pairId, members] of Map.groupBy(group, (row) => row.pairId)) {
      const strategies = index(members, "strategy");
      const verify = strategies.get("verify");
      const full = strategies.get("continue");
      const reason =
        exclusion(verify, runs, scores) ??
        exclusion(full, runs, scores) ??
        (verify.parentRunId !== full.parentRunId ? "different ancestors" : null);
      if (reason) excluded.push({ pairId, reason });
      else comparable.push({ verify, continue: full });
    }
    scenarios.push({
      scenario,
      comparable: comparable.length,
      excluded,
      metrics: pairedMetrics(comparable),
    });
  }
  return scenarios;
}
