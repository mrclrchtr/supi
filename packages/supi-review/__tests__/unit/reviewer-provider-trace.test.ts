import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { afterEach, expect, it, vi } from "vitest";
import { createIsolatedChildResources } from "../../src/tool/review_run/child-resources.ts";

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  resetDebugRegistry();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function reviewer(api = "openai-responses", provider = "opencode-go", abort = vi.fn()) {
  const root = mkdtempSync(join(tmpdir(), "review-provider-"));
  roots.push(root);
  const { resourceLoader } = createIsolatedChildResources(root, "protocol", root, {
    terminal: {},
    traceIdentity: { runKey: "run", taskId: "spec", batchId: "batch" },
  });
  await resourceLoader.reload();
  const extensions = resourceLoader.getExtensions().extensions;
  const model = { provider, id: "test-model", api };
  return async (type: string, fields: Record<string, unknown> = {}) => {
    for (const extension of extensions) {
      for (const handler of extension.handlers.get(type) ?? []) {
        expect(await handler({ type, ...fields }, { model, abort })).toBeUndefined();
      }
    }
  };
}

it("measures silence and thinking without interrupting until visible text follows a named submission", async () => {
  configureDebugRegistry({ enabled: true, agentAccess: "raw" });
  vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", "1");
  const abort = vi.fn();
  const emit = await reviewer("custom-api", "other", abort);
  const call = { type: "toolCall", name: "" };
  const delta = (type: string, value = "") =>
    emit("message_update", {
      assistantMessageEvent: { type, contentIndex: 0, partial: { content: [call] }, delta: value },
    });
  await emit("message_start", { message: { role: "assistant" } });
  await delta("text_delta", "private");
  await delta("toolcall_start");
  call.name = "submit_review";
  await delta("toolcall_delta", "private");
  await delta("toolcall_delta", "private");
  await emit("provider_stream_event", { data: {} });
  await delta("thinking_delta", "secret");
  await delta("text_delta", "  ");
  expect(abort).not.toHaveBeenCalled();
  await delta("text_delta", "!");
  await delta("text_delta", "!");
  expect(abort).toHaveBeenCalledTimes(1);
  const { events } = getDebugEvents({ source: "supi-review", category: "review-submission-guard" });
  expect(events.map((e) => e.data)).toMatchObject([
    {
      trigger: "text_after_submission",
      thinkingAfterSubmissionChars: 6,
      textAfterSubmissionChars: 3,
      streamIdleMs: expect.any(Number),
      action: "abort_requested",
    },
  ]);
  expect(JSON.stringify(events)).not.toMatch(/secret|private/);
});

it("reports an interrupted submission without inventing a trigger or reusing its state", async () => {
  configureDebugRegistry({ enabled: true });
  vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", "1");
  const abort = vi.fn();
  const emit = await reviewer("custom-api", "other", abort);
  const assistant = { role: "assistant" };
  await emit("message_start", { message: assistant });
  await emit("message_update", {
    assistantMessageEvent: {
      type: "toolcall_start",
      contentIndex: 0,
      partial: { content: [{ type: "toolCall", name: "submit_review" }] },
    },
  });
  await emit("message_update", {
    assistantMessageEvent: { type: "thinking_delta", delta: "wait" },
  });
  await emit("message_end", { message: { ...assistant, stopReason: "aborted" } });
  await emit("message_start", { message: assistant });
  await emit("message_update", {
    assistantMessageEvent: { type: "text_delta", delta: "New response" },
  });
  expect(abort).not.toHaveBeenCalled();
  const { events } = getDebugEvents({ source: "supi-review", category: "review-submission-guard" });
  expect(events.map((e) => e.data)).toMatchObject([
    { action: "observed", thinkingAfterSubmissionChars: 4, textAfterSubmissionChars: 0 },
  ]);
  expect(events[0]?.data).not.toHaveProperty("streamIdleMs");
});

function traces() {
  const { events } = getDebugEvents({
    source: "supi-review",
    category: "review-provider",
    includeRaw: true,
    allowRaw: true,
  });
  for (const event of events) {
    expect(event.rawData).toBeUndefined();
    // Live Debug must see the same fields as a persisted session, including zero counts.
    expect(event.data).toStrictEqual(JSON.parse(JSON.stringify(event.data)));
  }
  return events.map((event) => event.data);
}

it("does not start capture with Debug disabled even when enabled later in the request", async () => {
  vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", "1");
  configureDebugRegistry({ enabled: false });
  const emit = await reviewer();
  await emit("before_provider_request", { payload: {} });
  configureDebugRegistry({ enabled: true });
  await emit("agent_end");
  expect(traces()).toEqual([]);
});

it("requires explicit opt-in and compares empty Responses output with Pi's stop without storing content", async () => {
  configureDebugRegistry({ enabled: true, agentAccess: "raw" });
  const send = async () => {
    const emit = await reviewer();
    await emit("before_provider_request", {
      payload: { max_output_tokens: 30000, reasoning: { effort: "max" }, input: "private" },
    });
    await emit("after_provider_response", { status: 200, headers: { authorization: "private" } });
    await emit("provider_stream_event", {
      data: {
        type: "response.completed",
        response: {
          status: "completed",
          max_output_tokens: 20000,
          usage: { output_tokens: 8514, output_tokens_details: { reasoning_tokens: 8513 } },
          output: [
            { type: "reasoning", summary: "private" },
            { type: "message", content: [{ type: "output_text", text: "" }] },
          ],
        },
      },
    });
    await emit("message_end", {
      message: {
        role: "assistant",
        content: [{ type: "text", text: "" }],
        stopReason: "stop",
        usage: { output: 8514, reasoning: 8513 },
        errorMessage: "private",
      },
    });
  };
  vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", undefined);
  await send();
  expect(traces()).toEqual([]);
  vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", "1");
  await send();
  expect(traces()).toMatchObject([
    {
      model: "test-model",
      runKey: "run",
      taskId: "spec",
      batchId: "batch",
      effort: "max",
      outputLimit: 30000,
      httpStatus: 200,
      headersMs: expect.any(Number),
      firstEventMs: expect.any(Number),
      providerStatus: "completed",
      providerLimit: 20000,
      providerTextChars: 0,
      providerOutput: 8514,
      providerReasoning: 8513,
      stopReason: "stop",
      output: 8514,
      reasoning: 8513,
      textChars: 0,
      toolCalls: 0,
    },
  ]);
  expect(JSON.stringify(traces())).not.toContain("private");
});

it("only traces Go's OpenAI APIs and distinguishes explicit effort updates from the baseline", async () => {
  configureDebugRegistry({ enabled: true });
  vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", "1");
  for (const emit of [
    await reviewer("openai-responses", "openai"),
    await reviewer("anthropic-messages"),
    await reviewer(),
  ]) {
    await emit("before_provider_request", {
      payload: {
        reasoning: { effort: "medium" },
        input: [
          { type: "configuration_update", reasoning: { effort: "high" } },
          { type: "configuration_update", reasoning: { effort: "none" } },
        ],
      },
    });
    await emit("agent_end");
  }
  expect(traces()).toMatchObject([{ effort: "none" }]);
});

it("distinguishes unknown and explicit finish reasons from an interrupted stream", async () => {
  configureDebugRegistry({ enabled: true });
  vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", "1");
  const emit = await reviewer("openai-completions");
  for (const reason of ["network_error", "private"]) {
    await emit("before_provider_request", { payload: { reasoning_effort: "minimal" } });
    await emit("provider_stream_event", {
      data: {
        choices: [
          {
            delta: { reasoning_text: "private" },
            usage: { completion_tokens: 10, reasoning_tokens: 9 },
            finish_reason: reason,
          },
        ],
      },
    });
    await emit("provider_stream_event", { data: { choices: [{ finish_reason: "" }] } });
    await emit("agent_end");
  }
  expect(traces()).toMatchObject([
    { providerFinish: "other" },
    {
      providerFinish: "network_error",
      providerOutput: 10,
      providerReasoning: 9,
      firstReasoningMs: expect.any(Number),
      effort: "minimal",
    },
  ]);
  expect(JSON.stringify(traces())).not.toContain("private");
});

it("distinguishes streamed submission arguments from text after an aborted submission", async () => {
  configureDebugRegistry({ enabled: true, agentAccess: "raw" });
  vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", "1");
  const emit = await reviewer("openai-completions");
  await emit("before_provider_request", { payload: {} });
  await emit("provider_stream_event", {
    data: {
      choices: [
        { delta: { tool_calls: [{ function: { name: "submit_review", arguments: "private" } }] } },
      ],
    },
  });
  await emit("message_end", {
    message: {
      role: "assistant",
      stopReason: "aborted",
      usage: {},
      content: [
        { type: "text", text: "private" },
        { type: "toolCall", name: "submit_review" },
        { type: "text", text: "Done.".repeat(1000) },
        { type: "toolCall", name: "submit_review" },
      ],
    },
  });
  expect(traces()).toMatchObject([
    {
      firstSubmissionMs: expect.any(Number),
      submissionCalls: 2,
      textAfterSubmissionChars: 5000,
      stopReason: "aborted",
    },
  ]);
  expect(JSON.stringify(traces())).not.toMatch(/private|Done/);
});

it("distinguishes HTTP retries and streamed tool calls from an aborted Pi completion", async () => {
  configureDebugRegistry({ enabled: true, agentAccess: "raw" });
  vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", "1");
  const emit = await reviewer("openai-completions");
  await emit("before_provider_request", {
    payload: { max_tokens: 384000, thinking: { type: "enabled" }, reasoning_effort: "high" },
  });
  await emit("after_provider_response", { status: 429 });
  await emit("after_provider_response", { status: 200 });
  await emit("provider_stream_event", {
    data: { choices: [{ delta: { reasoning_content: "private" } }] },
  });
  await emit("provider_stream_event", { data: { choices: [{ delta: { content: "private" } }] } });
  await emit("provider_stream_event", {
    data: {
      choices: [
        {
          delta: { tool_calls: [{ function: { arguments: "private" } }] },
          finish_reason: "tool_calls",
        },
      ],
    },
  });
  await emit("provider_stream_event", { data: { usage: { completion_tokens: 21 } } });
  await emit("message_end", {
    message: {
      role: "assistant",
      stopReason: "aborted",
      content: [],
      usage: { input: 120, cacheRead: 90 },
    },
  });
  expect(traces()).toMatchObject([
    {
      effort: "high",
      outputLimit: 384000,
      thinking: "enabled",
      httpResponses: 2,
      firstHttpStatus: 429,
      httpStatus: 200,
      events: 4,
      firstTextMs: expect.any(Number),
      providerOutput: 21,
      firstReasoningMs: expect.any(Number),
      firstToolMs: expect.any(Number),
      lastEventMs: expect.any(Number),
      providerFinish: "tool_calls",
      stopReason: "aborted",
      toolCalls: 0,
      input: 120,
      cacheRead: 90,
    },
  ]);
  expect(JSON.stringify(traces())).not.toContain("private");
});

it("keeps terminal provider facts distinct from Pi and flushes unfinished attempts once per reviewer", async () => {
  configureDebugRegistry({ enabled: true, agentAccess: "raw" });
  vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", "1");
  const a = await reviewer();
  const b = await reviewer();
  const request = { payload: { reasoning: { effort: "private" }, max_output_tokens: "private" } };
  await a("before_provider_request", request);
  await b("before_provider_request", request);
  await a("provider_stream_event", {
    data: { type: "response.reasoning_text.delta", delta: "private" },
  });
  await a("provider_stream_event", {
    data: { type: "response.output_text.delta", delta: "private" },
  });
  await a("provider_stream_event", {
    data: {
      type: "response.output_item.added",
      item: { type: "function_call", arguments: "private" },
    },
  });
  await a("provider_stream_event", {
    data: {
      type: "response.incomplete",
      response: {
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
        output: [{ type: "function_call", arguments: "private" }],
      },
    },
  });
  await a("message_end", {
    message: { role: "assistant", stopReason: "length", content: [], usage: {} },
  });
  await b("before_provider_request", request);
  await b("provider_stream_event", {
    data: {
      type: "response.failed",
      response: { status: "failed", error: { message: "private" } },
    },
  });
  await b("agent_end");
  await b("session_shutdown");
  const rows = traces();
  expect(rows).toMatchObject([
    { request: 2, providerStatus: "failed", end: "agent_end", events: 1 },
    { request: 1, end: "superseded", events: 0 },
    {
      request: 1,
      providerStatus: "incomplete",
      incompleteReason: "max_output_tokens",
      firstReasoningMs: expect.any(Number),
      firstTextMs: expect.any(Number),
      providerToolCalls: 1,
      firstToolMs: expect.any(Number),
      stopReason: "length",
      toolCalls: 0,
    },
  ]);
  expect(JSON.stringify(rows)).not.toContain("private");
});

it("counts refusal text and custom calls without copying either into the trace", async () => {
  configureDebugRegistry({ enabled: true, agentAccess: "raw" });
  vi.stubEnv("SUPI_REVIEW_PROVIDER_TRACE", "1");
  const emit = await reviewer();
  await emit("before_provider_request", { payload: {} });
  await emit("provider_stream_event", {
    data: { type: "response.refusal.delta", delta: "private" },
  });
  await emit("provider_stream_event", {
    data: { type: "response.custom_tool_call_input.delta", delta: "private" },
  });
  await emit("provider_stream_event", {
    data: {
      type: "response.completed",
      response: {
        output: [
          { type: "message", content: [{ type: "refusal", refusal: "private" }] },
          { type: "custom_tool_call", input: "private" },
        ],
      },
    },
  });
  await emit("agent_end");
  expect(traces()).toMatchObject([
    {
      firstTextMs: expect.any(Number),
      firstToolMs: expect.any(Number),
      providerTextChars: 7,
      providerToolCalls: 1,
    },
  ]);
  expect(JSON.stringify(traces())).not.toContain("private");
});
