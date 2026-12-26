import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  InMemoryCredentialStore,
  InMemoryModelsStore,
} from "@earendil-works/pi-ai";
import { ModelRegistry, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { makeCtx } from "@mrclrchtr/supi-test-utils";
import { expect, it } from "vitest";
import { runPairs } from "../fix-verification-benchmark.mjs";
import { prepare } from "../fix-verification-fixtures.mjs";

function review(title, reconciliation, verify = false) {
  const finding = {
    title,
    description: "summary.mjs drops item.name, so display returns placeholders.",
    location: { path: "summary.mjs", startLine: 3, endLine: 3 },
    blocksAcceptance: true,
    impact: "medium",
    effort: "small",
    confidence: 0.99,
  };
  const submission = {
    summary: title ?? "Rows now include the original name.",
    findings: title ? [finding] : [],
    criteriaCoverage: { status: "complete" },
    ...(reconciliation && { reconciliation }),
    ...(verify && {
      coverage: {
        ...(verify === "escalate"
          ? { status: "unbounded", reason: "Unknown impact" }
          : { status: "complete" }),
        checked: "Row names",
        excluded: "Unrelated files",
      },
    }),
  };
  return [
    fauxToolCall("read", { path: "summary.mjs" }),
    fauxToolCall("submit_review", submission),
  ].map((call) => fauxAssistantMessage(call, { stopReason: "toolUse" }));
}

it("forks the initial checkpoint and records each amended predecessor in the JSONL", async () => {
  const faux = fauxProvider();
  const open = [
    { reference: "F1", disposition: "open", currentFinding: 1, explanation: "Still price only." },
  ];
  const resolved = [
    { reference: "F2", disposition: "resolved", explanation: "Rows now copy item.name." },
  ];
  const histories = [];
  function secondAmend(verify) {
    const [read, submit] = review(null, resolved, verify);
    return [
      (context) => {
        histories.push(JSON.stringify(context.messages));
        return read;
      },
      submit,
    ];
  }
  faux.setResponses([
    ...review("Names missing from rows"),
    ...review("Rows still lack names", open, true),
    ...review("Display still loses names", open),
    ...secondAmend(false),
    ...secondAmend(true),
  ]);
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsStore: new InMemoryModelsStore(),
    modelsPath: null,
    allowModelNetwork: false,
  });
  const cwd = await mkdtemp(join(tmpdir(), "supi-fix-verification-"));
  try {
    runtime.registerNativeProvider(faux.provider);
    const ctx = makeCtx({ cwd, model: faux.getModel(), modelRegistry: new ModelRegistry(runtime) });
    const fixture = prepare(cwd);
    fixture.cases = fixture.cases.filter(({ id }) => id === "amend" || id === "second");
    await mkdir(join(cwd, ".pi/supi"), { recursive: true });
    await writeFile(
      join(cwd, ".pi/supi/config.json"),
      JSON.stringify({
        review: {
          agentModel: "current",
          recoveryModel: "disabled",
          reviewerCodemodeEnabled: false,
        },
      }),
    );
    const lines = [];
    await runPairs({
      cwd,
      ctx,
      fixture,
      emit: (row) => lines.push(JSON.stringify(row)),
      repeat: 0,
    });
    const rows = lines.map((line) => JSON.parse(line));
    expect(rows).toMatchObject([
      { strategy: "initial", verdict: "issues", findings: [{ reference: "F1" }] },
      { scenario: "amend", strategy: "verify", outcome: "issues" },
      { scenario: "amend", strategy: "continue", verdict: "issues" },
      { scenario: "second", strategy: "continue", verdict: "pass" },
      { scenario: "second", strategy: "verify", outcome: "verified" },
    ]);
    expect(new Set(rows.map(({ runId }) => runId)).size).toBe(5);
    for (const row of rows) {
      expect(row.status).toBe("completed");
      expect(row.callerBytes).toBeGreaterThan(0);
      expect(row.durationMs).toBeGreaterThanOrEqual(0);
      expect(row.toolCalls).toBeGreaterThan(0);
      expect(row.cacheWrite).toBeGreaterThan(0);
    }
    const [initial, verify, full, nextFull, nextVerify] = rows;
    for (const first of [verify, full]) {
      expect(first.parentRunId).toBe(initial.runId);
      expect(first.reconciliation).toMatchObject([{ reference: "F1", disposition: "open" }]);
    }
    for (const second of [nextFull, nextVerify]) {
      expect(second.parentRunId).toBe(verify.runId);
      expect(second.reconciliation).toMatchObject([{ reference: "F2", disposition: "resolved" }]);
    }
    expect(histories).toHaveLength(2);
    for (const history of histories) {
      expect(history).toContain("Rows still lack names");
      expect(history).not.toContain("Display still loses names");
    }
    faux.setResponses([
      ...review("Missing names"),
      ...review("Unbounded impact", open, "escalate"),
      ...review("Display still loses names", open),
    ]);
    const attempts = [];
    await runPairs({ cwd, ctx, fixture, emit: (row) => attempts.push(row), repeat: 0 });
    expect(attempts[1].outcome).toBe("full_review_required");
    expect(attempts.slice(3).map((row) => row.status)).toEqual(["blocked", "blocked"]);
  } finally {
    await runtime.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
}, 30_000);
