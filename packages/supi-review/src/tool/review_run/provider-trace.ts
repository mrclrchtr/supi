import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isDebugRegistryEnabled, recordDebugEvent } from "@mrclrchtr/supi-core/debug";
import { isRecord } from "./submission-fields.ts";

function known(value: unknown, allowed: readonly string[]) {
  return typeof value === "string" && allowed.includes(value) ? value : undefined;
}

type Trace = Record<string, string | number | undefined> & {
  events: number;
  httpResponses: number;
};

function observeCompletion(trace: Trace, choice: unknown, now: number) {
  if (!isRecord(choice)) return;
  if (choice.finish_reason != null) {
    trace.providerFinish = known(choice.finish_reason, [
      "stop",
      "length",
      "tool_calls",
      "function_call",
      "content_filter",
    ]);
  }
  const delta = choice.delta;
  if (!isRecord(delta)) return;
  if (delta.reasoning_content || delta.reasoning) trace.firstReasoningMs ??= now;
  if (delta.content) trace.firstTextMs ??= now;
  if (Array.isArray(delta.tool_calls) && delta.tool_calls.length) trace.firstToolMs ??= now;
}

function observeUsage(trace: Trace, usage: unknown) {
  if (!isRecord(usage)) return;
  const output = usage.output_tokens ?? usage.completion_tokens;
  const details = usage.output_tokens_details ?? usage.completion_tokens_details;
  if (typeof output === "number") trace.providerOutput = output;
  if (isRecord(details) && typeof details.reasoning_tokens === "number")
    trace.providerReasoning = details.reasoning_tokens;
}

function observeTerminalResponse(trace: Trace, response: unknown) {
  if (!isRecord(response)) return;
  trace.providerStatus = known(response.status, ["completed", "incomplete", "failed", "cancelled"]);
  if (isRecord(response.incomplete_details)) {
    trace.incompleteReason = known(response.incomplete_details.reason, [
      "max_output_tokens",
      "content_filter",
    ]);
  }
  observeUsage(trace, response.usage);
  if (typeof response.max_output_tokens === "number")
    trace.providerLimit = response.max_output_tokens;
  if (Array.isArray(response.output)) observeOutput(trace, response.output);
}

function observeOutput(trace: Trace, output: unknown[]) {
  let calls = 0;
  let chars = 0;
  for (const item of output) {
    if (!isRecord(item)) continue;
    if (item.type === "function_call") calls++;
    if (item.type !== "message" || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (isRecord(part) && part.type === "output_text" && typeof part.text === "string")
        chars += part.text.length;
    }
  }
  trace.providerToolCalls = calls;
  trace.providerTextChars = chars;
}

function observeResponse(trace: Trace, data: Record<string, unknown>, now: number) {
  switch (data.type) {
    case "response.output_item.added":
      if (isRecord(data.item) && data.item.type === "function_call") trace.firstToolMs ??= now;
      break;
    case "response.function_call_arguments.delta":
      trace.firstToolMs ??= now;
      break;
    case "response.reasoning_summary_text.delta":
    case "response.reasoning_text.delta":
      trace.firstReasoningMs ??= now;
      break;
    case "response.output_text.delta":
      trace.firstTextMs ??= now;
      break;
    case "error":
    case "response.completed":
    case "response.incomplete":
    case "response.failed": {
      trace.terminalEvent = data.type;
      observeTerminalResponse(trace, data.response);
    }
  }
}

/** Retain only allowlisted metadata; never keep a payload, stream chunk or message between hooks. */
export function registerProviderTrace(pi: ExtensionAPI): void {
  if (process.env.SUPI_REVIEW_PROVIDER_TRACE !== "1" || !isDebugRegistryEnabled()) return;
  let trace: Trace | undefined;
  const reviewer = randomUUID();
  let request = 0;
  let start = 0;
  const elapsed = () => Math.round(performance.now() - start);
  function finish(end: string) {
    if (!trace) return;
    recordDebugEvent({
      source: "supi-review",
      level: "debug",
      category: "review-provider",
      message: "Reviewer provider request",
      data: { ...trace, durationMs: elapsed(), end },
    });
    trace = undefined;
  }
  pi.on("before_provider_request", ({ payload }, ctx) => {
    finish("superseded");
    if (!isRecord(payload) || !isDebugRegistryEnabled()) return;
    start = performance.now();
    const effort = isRecord(payload.reasoning)
      ? payload.reasoning.effort
      : payload.reasoning_effort;
    const limit = payload.max_output_tokens ?? payload.max_tokens ?? payload.max_completion_tokens;
    trace = {
      reviewer,
      request: ++request,
      provider: ctx.model?.provider,
      model: ctx.model?.id,
      api: ctx.model?.api,
      effort: known(effort, ["low", "medium", "high", "xhigh", "max"]),
      outputLimit: typeof limit === "number" ? limit : undefined,
      thinking: isRecord(payload.thinking)
        ? known(payload.thinking.type, ["enabled", "disabled"])
        : undefined,
      events: 0,
      httpResponses: 0,
    };
  });
  pi.on("after_provider_response", ({ status }) => {
    if (!trace) return;
    trace.httpResponses++;
    trace.headersMs = elapsed();
    trace.firstHeadersMs ??= trace.headersMs;
    trace.firstHttpStatus ??= status;
    trace.httpStatus = status;
  });
  pi.on("provider_stream_event", ({ data }) => {
    if (!trace || !isRecord(data)) return;
    const now = elapsed();
    trace.events++;
    trace.firstEventMs ??= now;
    trace.lastEventMs = now;
    if (Array.isArray(data.choices)) {
      observeCompletion(trace, data.choices[0], now);
      observeUsage(trace, data.usage);
    } else observeResponse(trace, data, now);
  });
  pi.on("message_end", ({ message }) => {
    if (!trace || message.role !== "assistant") return;
    Object.assign(trace, {
      stopReason: message.stopReason,
      input: message.usage.input,
      cacheRead: message.usage.cacheRead,
      output: message.usage.output,
      reasoning: message.usage.reasoning,
      textChars: message.content.reduce(
        (n, item) => n + (item.type === "text" ? item.text.length : 0),
        0,
      ),
      toolCalls: message.content.filter((item) => item.type === "toolCall").length,
    });
    finish("message_end");
  });
  pi.on("agent_end", () => finish("agent_end"));
  pi.on("session_shutdown", () => finish("session_shutdown"));
}
