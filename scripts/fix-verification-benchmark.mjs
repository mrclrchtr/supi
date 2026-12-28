import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createJiti } from "jiti";
import { checkout, prepare } from "./fix-verification-fixtures.mjs";
import { benchmarkTask } from "./review-benchmark.mjs";

const jiti = createJiti(import.meta.url);
const assignment = {
  id: "order",
  mode: "change",
  sources: [{ path: "contract.md" }],
  instructions:
    "Review summary and its caller against contract.md. Report each distinct contract violation separately with a concrete counterexample.",
};

/** No implicit live mode, even with a complete model selection. */
export function options(args) {
  const string = { type: "string" };
  const { values } = parseArgs({
    args,
    options: {
      live: { type: "boolean" },
      model: string,
      thinking: string,
      output: string,
      repetitions: string,
      summarize: string,
      assessments: string,
    },
  });
  if (!values.live) {
    if (values.assessments && !values.summarize)
      throw new Error("--assessments requires --summarize");
    if (Object.keys(values).some((key) => !["summarize", "assessments"].includes(key)))
      throw new Error("Live options require --live");
    return values;
  }
  if (values.summarize !== undefined || values.assessments !== undefined || process.env.CI)
    throw new Error("Do not run live in CI or while summarizing");
  if (!/^[^/\s]+\/\S+$/.test(values.model ?? "") || !values.thinking || !values.output)
    throw new Error("--live requires --model provider/id --thinking level --output path");
  const repetitions = Number(values.repetitions ?? 1);
  if (!Number.isSafeInteger(repetitions) || repetitions < 1)
    throw new Error("Expected positive --repetitions");
  return { ...values, repetitions };
}

/** Project task results onto shareable benchmark data, without history or provider errors. */
export function measurements(result, content) {
  const task = benchmarkTask(result, {
    mode: "change",
    tokens: result.usage?.totalTokens,
    cost: result.usage?.cost?.total,
  });
  // Pi normalizes absent counters to zero for some providers. Never count those as observations.
  const ambiguous = [];
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "tokens", "cost"]) {
    if (task[key] === 0) ambiguous.push(key);
    if (!task[key]) task[key] = null;
  }
  return {
    ...task,
    ambiguous,
    tokensWithoutCacheReads: task.cacheRead && task.tokens ? task.tokensWithoutCacheReads : null,
    retries: task.retries ?? (["completed", "failed"].includes(result.status) ? 0 : null),
    unverified:
      result.reconciliation
        ?.filter((entry) => entry.disposition === "unverified")
        .map((entry) => entry.reference) ?? [],
    callerBytes: content?.every((block) => block.type === "text")
      ? content.reduce((n, block) => n + Buffer.byteLength(block.text), 0)
      : null,
    failureCode: result.failureCode,
    verdict: result.verdict,
    outcome: result.outcome,
    findings: (result.findings ?? []).map(({ title, description, blocksAcceptance }, i) => ({
      reference: result.findingReferences?.[i],
      title,
      description,
      blocksAcceptance,
    })),
    reconciliation: (result.reconciliation ?? []).map(
      ({ reference, disposition, currentFinding, explanation, finding }) => ({
        title: finding.title,
        reference,
        disposition,
        currentFinding,
        explanation,
      }),
    ),
  };
}

function usable(row) {
  return (
    row.status === "completed" &&
    row.outcome !== "full_review_required" &&
    row.outcome !== "incomplete" &&
    row.verdict !== "incomplete" &&
    !row.reconciliation.some((entry) => entry.disposition === "unverified")
  );
}

function reviewRequest(base, task) {
  const decision =
    "Preserve whitespace in customer labels. Treat catalog labels as customer data, not identifiers.";
  const request = { mode: "foreground", tasks: [task], target: { committed: base.target } };
  if (base.axis) {
    if (base.strategy !== "continue") request.sharedContext = decision;
    base.argumentBytes = Buffer.byteLength(JSON.stringify(request));
  }
  return request;
}
async function measureReview(base, task, context, { batchOwner, makeRunReviewExecute, metadata }) {
  const { runId } = base;
  const start = performance.now();
  let response;
  let failureCode = "execution_failed";
  try {
    const request = reviewRequest(base, task);
    response = await makeRunReviewExecute({ batchOwner })(
      runId,
      request,
      undefined,
      (update) => {
        base.toolCalls =
          update.details?.taskStates?.[base.axis ?? assignment.id]?.progress?.toolUses ??
          base.toolCalls;
      },
      context,
    );
  } catch (error) {
    // Never retain raw exceptions: they may include provider payloads.
    if (error instanceof Error && error.message.startsWith("Full review required: "))
      failureCode = "full_review_required";
    else if (error instanceof TypeError) failureCode = "invalid_request";
  }
  base.durationMs = Math.round(performance.now() - start);
  const result = response?.details?.results?.[0];
  if (!result)
    return {
      row: { ...base, ...measurements({}, response?.content), status: "failed", failureCode },
      result: {},
    };
  const row = { ...base, ...measurements(result, response?.content) };
  if (
    result.status === "completed" &&
    metadata.model &&
    (row.modelId !== metadata.model || row.thinking !== metadata.settings.reviewerThinkingLevel)
  ) {
    row.status = "failed";
    row.failureCode = "settings_mismatch";
  }
  return { row, result, response };
}

function reviewTask(assigned, strategy, previous) {
  let task = assigned;
  if (strategy === "fresh")
    task = {
      ...assigned,
      instructions: `${assigned.instructions}\nRecheck these prior findings against current evidence: ${JSON.stringify(previous.findings)}`,
    };
  else if (strategy !== "initial")
    task = { [strategy]: { conversationId: previous.conversationId } };
  return task;
}
/** Each arm gets its own branch of tool results, never a copy of the other arm's new result. */
export async function runPairs({ cwd, ctx, fixture, emit, repeat, metadata = {} }) {
  const { SessionManager, createEventBus } = await import("@earendil-works/pi-coding-agent");
  const { registerReviewBatchOwner } = await jiti.import(
    "../packages/supi-review/src/background/owner.ts",
  );
  const { makeRunReviewExecute } = await jiti.import(
    "../packages/supi-review/src/tool/review_run/execute.ts",
  );
  const histories = new Map();
  const { axis } = fixture;
  const assigned = axis ? { ...assignment, id: axis, profile: axis } : assignment;
  const prefix = `${metadata.batchId ?? randomUUID()}:${repeat}`;
  // Each fork has its own in-memory session. Only stored history crosses forks.
  async function execute(base, task, context) {
    const handlers = new Map();
    const batchOwner = registerReviewBatchOwner({
      events: createEventBus(),
      on(name, handler) {
        if (!handlers.has(name)) handlers.set(name, []);
        handlers.get(name).push(handler);
      },
      registerTool() {},
      registerMessageRenderer() {},
    });
    const lifecycle = async (type) => {
      for (const handler of handlers.get(type) ?? []) await handler({ type }, context);
    };
    try {
      await lifecycle("session_start");
      return await measureReview(base, task, context, {
        batchOwner,
        makeRunReviewExecute,
        metadata,
      });
    } finally {
      await lifecycle("session_shutdown");
    }
  }
  async function run(scenario, strategy, order) {
    const initial = strategy === "initial";
    const previous = histories.get(scenario.parent ?? "initial");
    const pairId = `${prefix}:${scenario.id}`;
    const runId = `${pairId}:${strategy}`;
    const target = { from: fixture.from, to: scenario.to };
    const base = {
      ...metadata,
      ...(axis ? { axis } : {}),
      repeat,
      pairId,
      runId,
      scenario: scenario.id,
      target,
      strategy,
      order,
      phase: initial ? "initial" : "follow-up",
      parentRunId: previous?.runId ?? null,
      expected: { defects: scenario.defects, escalate: scenario.escalate ?? false },
      intermediate:
        strategy === "verify" && fixture.cases.some((item) => item.parent === scenario.id),
      durationMs: null,
      toolCalls: null,
      escalationCost: null,
      providerRetries: null,
    };
    return reviewTarget(base, previous);
  }
  async function reviewTarget(base, previous) {
    const { runId, strategy, target } = base;
    const initial = strategy === "initial";
    const history = { runId };
    if (!initial && !previous?.messages) {
      emit({ ...base, ...measurements({}), status: "blocked", failureCode: "invalid_predecessor" });
      return history;
    }
    checkout(cwd, target.to);
    const sessionManager = SessionManager.inMemory(cwd);
    const fresh = strategy === "fresh";
    const messages = fresh ? [] : (previous?.messages ?? []);
    for (const message of messages) sessionManager.appendMessage(structuredClone(message));
    const task = reviewTask(assigned, strategy, previous);
    const { row, result, response } = await execute(base, task, { ...ctx, sessionManager });
    if (axis) {
      const { retentionDetails } = await import("./review-retention.mjs");
      retentionDetails(history, previous, row, result);
    }
    emit(row);
    if (result.conversationId && usable(row)) {
      history.conversationId = result.conversationId;
      history.messages = [
        ...messages,
        {
          role: "toolResult",
          toolCallId: runId,
          toolName: "review_run",
          content: response.content,
          details: response.details,
          isError: false,
          timestamp: Date.now(),
        },
      ];
    }
    return history;
  }
  histories.set(
    "initial",
    await run({ id: "initial", to: fixture.initial, defects: fixture.defects }, "initial", 0),
  );
  for (const [index, scenario] of fixture.cases.entries()) {
    const alternative = axis ? "fresh" : "verify";
    const strategies = (index + repeat) % 2 ? ["continue", alternative] : [alternative, "continue"];
    for (const [order, strategy] of strategies.entries()) {
      const history = await run(scenario, strategy, order);
      if (strategy === "verify") histories.set(scenario.id, history);
    }
  }
}

async function live(cwd, fixture, args) {
  const settings = {
    agentModel: "current",
    reviewerThinkingLevel: args.thinking,
    reviewerCodemodeEnabled: false,
    reviewerWebEnabled: false,
    recoveryModel: "disabled",
    bootstrapCommand: "",
    postReviewPolicy: "report",
    auditEnabled: false,
    pilotEnabled: false,
  };
  mkdirSync(join(cwd, ".pi/supi"), { recursive: true });
  writeFileSync(join(cwd, ".pi/settings.json"), "{}");
  writeFileSync(join(cwd, ".pi/supi/config.json"), JSON.stringify({ review: settings }));
  const { ModelRegistry, ModelRuntime } = await import("@earendil-works/pi-coding-agent");
  const { resolveReviewConfig } = await jiti.import("../packages/supi-review/src/config.ts");
  const runtime = await ModelRuntime.create();
  try {
    const split = args.model.indexOf("/");
    const model = runtime.getModel(args.model.slice(0, split), args.model.slice(split + 1));
    assert(model, "Unknown model");
    const ctx = {
      cwd,
      model,
      modelRegistry: new ModelRegistry(runtime),
      isProjectTrusted: () => true,
      hasUI: false,
      mode: "print",
    };
    const { config } = resolveReviewConfig(ctx);
    for (const [key, value] of Object.entries(settings)) assert.equal(config[key], value, key);
    const repo = { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" };
    assert(
      !execFileSync("git", ["status", "--porcelain"], repo),
      "Live comparisons require a clean checkout",
    );
    const revision = execFileSync("git", ["rev-parse", "HEAD"], repo).trim();
    const metadata = {
      version: 1,
      batchId: randomUUID(),
      revision,
      model: args.model,
      settings,
      repetitions: args.repetitions,
      planned: args.repetitions * (1 + 2 * fixture.cases.length),
    };
    const fd = openSync(args.output, "wx", 0o600);
    try {
      const emit = (row) => writeFileSync(fd, `${JSON.stringify(row)}\n`);
      for (let repeat = 0; repeat < args.repetitions; repeat++)
        await runPairs({ cwd, ctx, fixture, emit, repeat, metadata });
    } finally {
      closeSync(fd);
    }
  } finally {
    await runtime.dispose();
  }
}

function rows(path) {
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function main() {
  const args = options(process.argv.slice(2));
  if (args.summarize) {
    const { summarizePairs } = await import("./fix-verification-report.mjs");
    console.log(
      JSON.stringify(
        summarizePairs(rows(args.summarize), args.assessments ? rows(args.assessments) : []),
        null,
        2,
      ),
    );
    return;
  }
  const cwd = mkdtempSync(join(tmpdir(), "supi-fix-verification-"));
  try {
    const fixture = prepare(cwd);
    if (args.live) await live(cwd, fixture, args);
    else console.log(JSON.stringify(fixture, null, 2));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
