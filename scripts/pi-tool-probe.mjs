#!/usr/bin/env node
/** Live, synthetic tool calls only. Never print provider errors: they can include arguments. */
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { cleanupSessionResources, validateToolArguments } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { Value } from "typebox/value";
import { completeSimpleModelRequest } from "../packages/supi-core/src/llm.ts";
import { createReviewSubmissionTool } from "../packages/supi-review/src/tool/review_run/child-tools.ts";

import { fieldMetrics, fieldSamples, providerArguments } from "./pi-tool-probe-fields.mjs";

const usage = `Usage: pnpm probe:tool submit_review --model provider/id [--compare default,prefer] [--samples N]
Sends one synthetic live request per sample and mode (default: one prefer request).
Requests may incur charges. Output contains aggregate measurements only.`;

function reviewCase(index) {
  const tool = createReviewSubmissionTool({});
  const evidence = [
    "A cache key omits the tenant, exposing invoices across tenants. Include the tenant in the key.",
    "A retry after timeout can charge a customer twice. Reuse an idempotency key.",
    "An exception leaves the file locked and blocks other writers. Release the lock in finally.",
  ];
  return {
    tool,
    prompt: `All criteria were checked. Report exactly one confirmed regression in module ${index + 1}. No location is known. ${evidence[index % evidence.length]}`,
  };
}

// Responses can declare tools on a transcript item instead of at the top level.
function declaration(payload, name) {
  const tools = [
    ...(payload.tools ?? []),
    ...(Array.isArray(payload.input) ? payload.input.flatMap((item) => item.tools ?? []) : []),
  ];
  return tools.map((item) => item.function ?? item).find((item) => item.name === name);
}

async function measure(runtime, model, mode, { tool, prompt }) {
  const { name, description, parameters, constrainedSampling } = tool;
  const sessionId = randomUUID();
  const start = performance.now();
  let schema;
  const signal = AbortSignal.timeout(90_000);
  const row = { strict: "unknown" };
  const provider = providerArguments();
  let prepared = false;
  const failed = () => ({
    ...row,
    result: "provider error",
    failure: signal.aborted ? "timeout" : prepared ? "after payload" : "before payload",
  });
  let response;
  try {
    response = await completeSimpleModelRequest(
      { modelRegistry: runtime, sessionManager: { getSessionId: () => sessionId } },
      model,
      {
        systemPrompt: `Your investigation is complete. Call ${name} exactly once with the result.`,
        messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
        tools: [
          {
            name,
            description,
            parameters,
            constrainedSampling: mode === "prefer" ? constrainedSampling : false,
          },
        ],
      },
      {
        affinityScope: "tool-probe",
        signal,
        transport: "sse",
        maxRetries: 0,
        onProviderStreamEvent: provider.observe,
        onPayload(payload) {
          prepared = true;
          const sent = declaration(payload, name);
          if (!sent) return;
          row.strict = sent.strict === true ? "true" : "not set";
          schema = sent.parameters ?? sent.input_schema;
        },
      },
    );
  } catch {
    row.ms = performance.now() - start;
    return failed();
  }
  row.ms = performance.now() - start;
  row.tokens = response.usage?.totalTokens;
  if (["error", "aborted"].includes(response.stopReason)) return failed();
  if (response.stopReason === "length") return { ...row, result: "truncated" };
  const calls = response.content.filter((item) => item.type === "toolCall");
  if (calls.length !== 1 || calls[0].name !== name) return { ...row, result: "unexpected calls" };
  const [call] = calls;
  const raw = provider.read(call);
  row.Provider = fieldSamples(raw);
  row.Parsed = fieldSamples(call.arguments, raw);
  if (schema) row.valid = Value.Check(schema, call.arguments);
  try {
    const args = validateToolArguments(tool, call);
    row.Validated = fieldSamples(args, raw);
    const result = await tool.execute(call.id, args);
    row.result = result.isError ? "rejected" : "accepted";
    if (!result.isError) row.Stored = fieldSamples(result.details, raw);
  } catch {
    row.result = "rejected";
  }
  return row;
}

function summarize(rows) {
  const times = rows.map((row) => row.ms).sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  const count = (test) => rows.filter(test).length;
  return {
    attempts: rows.length,
    ...fieldMetrics(rows),
    strict: count((r) => r.strict === "true"),
    unknown: count((r) => r.strict === "unknown"),
    schemaValid: count((r) => r.valid),
    checked: count((r) => r.valid !== undefined),
    accepted: count((r) => r.result === "accepted"),
    rejected: count((r) => r.result === "rejected"),
    unexpectedCalls: count((r) => r.result === "unexpected calls"),
    truncated: count((r) => r.result === "truncated"),
    providerErrors: count((r) => r.result === "provider error"),
    failureStage: rows.at(-1).failure ?? "-",
    medianMs: Math.round((times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2),
    tokens: rows.every((r) => Number.isFinite(r.tokens))
      ? rows.reduce((sum, r) => sum + r.tokens, 0)
      : "unknown",
  };
}

/** Alternate paired requests and stop on provider failure without changing the model or retrying. */
export async function probe(runtime, model, samples, compare) {
  const modes = compare ? ["default", "prefer"] : ["prefer"];
  const rows = Object.fromEntries(modes.map((mode) => [mode, []]));
  samplesLoop: for (let i = 0; i < samples; i++) {
    for (const mode of modes) {
      const row = await measure(runtime, model, mode, reviewCase(i));
      rows[mode].push(row);
      if (row.result === "provider error") break samplesLoop;
    }
    modes.reverse();
  }
  return Object.fromEntries(
    Object.entries(rows)
      .filter(([, values]) => values.length)
      .map(([mode, values]) => [mode, summarize(values)]),
  );
}

/** Validate the requested model and call count before loading credentials. */
export function parseProbeArgs(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      model: { type: "string" },
      compare: { type: "string" },
      samples: { type: "string", default: "1" },
      help: { type: "boolean" },
    },
  });
  if (values.help) return;
  const samples = Number(values.samples);
  const [provider, ...id] = values.model?.split("/") ?? [];
  if (
    positionals.length !== 1 ||
    positionals[0] !== "submit_review" ||
    !provider ||
    !id.length ||
    id.some((part) => !part) ||
    !/^[1-9]\d*$/.test(values.samples) ||
    !Number.isSafeInteger(samples * (values.compare ? 2 : 1)) ||
    (values.compare !== undefined && values.compare !== "default,prefer")
  )
    throw new Error(usage);
  return { provider, id: id.join("/"), samples, compare: Boolean(values.compare) };
}

async function main() {
  let options;
  try {
    options = parseProbeArgs(process.argv.slice(2));
  } catch {
    return fail(usage);
  }
  if (!options) return console.log(usage);
  const { provider, id, samples, compare } = options;
  const runtime = await ModelRuntime.create();
  const model = runtime.getModel(provider, id);
  if (!model)
    return fail(
      "Unknown model. Use a built-in or models.json model. Pi extensions are not loaded.",
    );
  console.log(
    `submit_review · ${model.provider}/${model.id} · up to ${samples * (compare ? 2 : 1)} live model calls · reasoning unspecified`,
  );
  const report = await probe(runtime, model, samples, compare);
  console.table(
    Object.fromEntries(
      Object.keys(Object.values(report)[0]).map((metric) => [
        metric,
        Object.fromEntries(Object.entries(report).map(([mode, stats]) => [mode, stats[metric]])),
      ]),
    ),
  );
  if (Object.values(report).some((r) => r.providerErrors))
    fail("Provider call failed. See failureStage; remaining samples were skipped.");
}

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // This standalone process owns every session, including pooled Codex sockets.
  main()
    .catch(() =>
      fail("Probe failed outside the provider call. Check the Pi runtime and configuration."),
    )
    .finally(() => cleanupSessionResources());
}
