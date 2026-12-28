import assert from "node:assert/strict";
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
import { runPairs } from "../../fix-verification-benchmark.mjs";
import { prepare, prepareRetention } from "../../fix-verification-fixtures.mjs";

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

async function main() {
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
    const ctx = {
      cwd,
      model: faux.getModel(),
      modelRegistry: new ModelRegistry(runtime),
      isProjectTrusted: () => true,
      hasUI: false,
      mode: "print",
    };
    const retention = process.argv.includes("--retention");
    const fixture = retention ? prepareRetention(cwd) : prepare(cwd);
    if (!retention)
      fixture.cases = fixture.cases.filter(({ id }) => id === "amend" || id === "second");
    await mkdir(join(cwd, ".pi/supi"), { recursive: true });
    await writeFile(join(cwd, ".pi/settings.json"), "{}");
    await writeFile(
      join(cwd, ".pi/supi/config.json"),
      JSON.stringify({
        review: {
          agentModel: "current",
          recoveryModel: "disabled",
          profileModels: {},
          bootstrapCommand: "",
          reviewerWebEnabled: false,
          auditEnabled: false,
          pilotEnabled: false,
          reviewerCodemodeEnabled: false,
        },
      }),
    );
    const emit = (row) => console.log(JSON.stringify(row));
    if (retention) {
      for (const axis of ["standards", "spec", "states"]) {
        function arm(fresh) {
          const [read, submit] = review(
            null,
            fresh ? undefined : [{ ...resolved[0], reference: "F1" }],
          );
          return [
            (context) => {
              const prompt = JSON.stringify(context.messages);
              assert(prompt.includes("Preserve whitespace"));
              assert(
                prompt.includes("F1") &&
                  prompt.includes("Names missing from rows") &&
                  prompt.includes("summary.mjs"),
              );
              assert(prompt.includes("drops item.name, so display returns placeholders."));
              assert.equal(prompt.includes("historical-assistant-marker"), !fresh);
              assert.equal(prompt.includes("const selected = items.slice(0, 3);"), !fresh);
              if (fresh) assert(prompt.includes('startLine\\":3'));
              assert.equal(
                context.messages.some((message) => message.role === "toolResult"),
                !fresh,
              );
              return read;
            },
            submit,
          ];
        }
        const initial = review("Names missing from rows");
        initial[0].content.unshift({ type: "text", text: "historical-assistant-marker" });
        faux.setResponses([...initial, ...arm(true), ...arm(false), ...arm(false), ...arm(true)]);
        await runPairs({ cwd, ctx, fixture: { ...fixture, axis }, emit, repeat: 0 });
      }
      return;
    }
    await runPairs({
      cwd,
      ctx,
      fixture,
      repeat: 0,
      emit(row) {
        assert.equal(
          row.status,
          "completed",
          `${row.scenario}/${row.strategy}: ${row.status} (${row.failureCode ?? "no failure code"})`,
        );
        emit(row);
      },
    });
    assert.equal(histories.length, 2);
    for (const history of histories) {
      assert(history.includes("Rows still lack names"), "Missing verify checkpoint");
      assert(!history.includes("Display still loses names"), "Unexpected continue checkpoint");
    }
    faux.setResponses([
      ...review("Missing names"),
      ...review("Unbounded impact", open, "escalate"),
      ...review("Display still loses names", open),
    ]);
    await runPairs({ cwd, ctx, fixture, emit, repeat: 0 });
  } finally {
    await runtime.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
}

const agent = await mkdtemp(join(tmpdir(), "supi-scripted-agent-"));
process.env.PI_CODING_AGENT_DIR = agent;
try {
  await main();
} finally {
  await rm(agent, { recursive: true, force: true });
}
