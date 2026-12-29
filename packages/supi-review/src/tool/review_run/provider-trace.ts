import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isDebugRegistryEnabled, recordDebugEvent } from "@mrclrchtr/supi-core/debug";
import type { ReviewPilotRecoveryObservation } from "../../pilot/records.ts";
import type { ReviewerInvocation, ReviewerRunResult } from "../../types.ts";
import type { ReviewRecoveryTerminalState } from "./child-tools.ts";
import { isRecord } from "./submission-fields.ts";

function known(value: unknown, allowed: readonly string[]) {
  if (typeof value !== "string" || !value) return undefined;
  return allowed.includes(value) ? value : "other";
}

type Trace = Record<string, string | number | undefined> & {
  events: number;
  httpResponses: number;
};

function observeCompletion(trace: Trace, choice: unknown, now: number) {
  if (!isRecord(choice)) return;
  if (choice.finish_reason) {
    trace.providerFinish = known(choice.finish_reason, [
      "stop",
      "end",
      "network_error",
      "length",
      "tool_calls",
      "function_call",
      "content_filter",
    ]);
  }
  const delta = choice.delta;
  if (!isRecord(delta)) return;
  if (delta.reasoning_content || delta.reasoning || delta.reasoning_text)
    trace.firstReasoningMs ??= now;
  if (delta.content) trace.firstTextMs ??= now;
  if (!Array.isArray(delta.tool_calls) || !delta.tool_calls.length) return;
  trace.firstToolMs ??= now;
  for (const call of delta.tool_calls) {
    if (isRecord(call) && isRecord(call.function) && call.function.name === "submit_review")
      trace.firstSubmissionMs ??= now;
  }
}

function observeUsage(trace: Trace, usage: unknown) {
  if (!isRecord(usage)) return;
  const output = usage.output_tokens ?? usage.completion_tokens;
  const details = usage.output_tokens_details ?? usage.completion_tokens_details;
  if (typeof output === "number") trace.providerOutput = output;
  const reasoning =
    (isRecord(details) ? details.reasoning_tokens : undefined) ?? usage.reasoning_tokens;
  if (typeof reasoning === "number") trace.providerReasoning = reasoning;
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

function isTool(type: unknown) {
  return type === "function_call" || type === "custom_tool_call";
}

function textLength(part: unknown) {
  if (!isRecord(part)) return 0;
  if (part.type === "refusal" && typeof part.refusal === "string") return part.refusal.length;
  return part.type === "output_text" && typeof part.text === "string" ? part.text.length : 0;
}

function observeOutput(trace: Trace, output: unknown[]) {
  let calls = 0;
  let chars = 0;
  for (const item of output) {
    if (!isRecord(item)) continue;
    if (isTool(item.type)) calls++;
    if (item.type !== "message" || !Array.isArray(item.content)) continue;
    for (const part of item.content) chars += textLength(part);
  }
  trace.providerToolCalls = calls;
  trace.providerTextChars = chars;
}

function observeResponse(trace: Trace, data: Record<string, unknown>, now: number) {
  switch (data.type) {
    case "response.output_item.added":
      if (isRecord(data.item) && isTool(data.item.type)) {
        trace.firstToolMs ??= now;
        if (data.item.name === "submit_review") trace.firstSubmissionMs ??= now;
      }
      break;
    case "response.custom_tool_call_input.delta":
    case "response.function_call_arguments.delta":
      trace.firstToolMs ??= now;
      break;
    case "response.reasoning_summary_text.delta":
    case "response.reasoning_text.delta":
      trace.firstReasoningMs ??= now;
      break;
    case "response.refusal.delta":
    case "response.output_text.delta":
      trace.firstTextMs ??= now;
      break;
    case "error":
    case "response.done":
    case "response.completed":
    case "response.incomplete":
    case "response.failed": {
      trace.terminalEvent = data.type;
      observeTerminalResponse(trace, data.response);
    }
  }
}

/** Correlate requests with a registered Reviewer Run without retaining its prompt or workspace. */
export interface TraceIdentity {
  readonly runKey: string;
  readonly taskId: string;
  readonly batchId: string;
}

function requestEffort(payload: Record<string, unknown>) {
  // Pi can pin the top-level effort for caching and update it in the Responses input.
  if (Array.isArray(payload.input)) {
    for (let index = payload.input.length - 1; index >= 0; index--) {
      const item: unknown = payload.input[index];
      if (isRecord(item) && item.type === "configuration_update" && isRecord(item.reasoning)) {
        return item.reasoning.effort;
      }
    }
  }
  return isRecord(payload.reasoning) ? payload.reasoning.effort : payload.reasoning_effort;
}

/** Record actual execution separately: Pi starts tool preflight even for invalid calls. */
export function traceSubmission(
  identity: TraceIdentity,
  invocation: ReviewerInvocation,
  terminal: ReviewRecoveryTerminalState,
  {
    outcome,
    recovery,
  }: { outcome: ReviewerRunResult["kind"]; recovery?: ReviewPilotRecoveryObservation },
) {
  if (process.env.SUPI_REVIEW_PROVIDER_TRACE !== "1" || !isDebugRegistryEnabled()) return;
  const { provider, api } = invocation.model.model;
  if (provider !== "opencode-go" || (api !== "openai-completions" && api !== "openai-responses"))
    return;
  recordDebugEvent({
    source: "supi-review",
    category: "review-submission",
    level: "debug",
    message: "Reviewer submission outcome",
    data: {
      runKey: identity.runKey,
      batchId: identity.batchId,
      taskId: identity.taskId,
      outcome,
      executions: terminal.executions ?? 0,
      terminal: terminal.choice ?? "none",
      ...(outcome === "canceled"
        ? { cancellationSignal: invocation.signal?.aborted === true }
        : {}),
      ...(recovery
        ? {
            recoveryStatus: recovery.status,
            attempts: recovery.attempts.map(({ kind, outcome }) => ({ kind, outcome })),
          }
        : {}),
    },
  });
}

/** Retain only allowlisted metadata; never keep a payload, stream chunk or message between hooks. */
export function registerProviderTrace(pi: ExtensionAPI, identity?: TraceIdentity): void {
  if (process.env.SUPI_REVIEW_PROVIDER_TRACE !== "1" || !isDebugRegistryEnabled()) return;
  let trace: Trace | undefined;
  const runKey = identity?.runKey ?? randomUUID();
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
      data: {
        ...Object.fromEntries(Object.entries(trace).filter(([, value]) => value !== undefined)),
        durationMs: elapsed(),
        end,
      },
    });
    trace = undefined;
  }
  pi.on("before_provider_request", ({ payload }, ctx) => {
    finish("superseded");
    if (!isRecord(payload) || !isDebugRegistryEnabled()) return;
    const model = ctx.model;
    if (
      model?.provider !== "opencode-go" ||
      (model.api !== "openai-responses" && model.api !== "openai-completions")
    )
      return;
    start = performance.now();
    const limit = payload.max_output_tokens ?? payload.max_tokens ?? payload.max_completion_tokens;
    trace = {
      runKey,
      taskId: identity?.taskId,
      batchId: identity?.batchId,
      request: ++request,
      provider: model.provider,
      model: model.id,
      api: model.api,
      effort: known(requestEffort(payload), [
        "none",
        "minimal",
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
      ]),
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
    if (trace.api === "openai-completions") {
      const choice: unknown = Array.isArray(data.choices) ? data.choices[0] : undefined;
      observeCompletion(trace, choice, now);
      observeUsage(trace, data.usage ?? (isRecord(choice) ? choice.usage : undefined));
    } else observeResponse(trace, data, now);
  });
  pi.on("message_end", ({ message }) => {
    if (!trace || message.role !== "assistant") return;
    let submissionCalls = 0;
    let textAfterSubmissionChars = 0;
    for (const item of message.content) {
      if (item.type === "toolCall" && item.name === "submit_review") submissionCalls++;
      if (submissionCalls && item.type === "text") textAfterSubmissionChars += item.text.length;
    }
    Object.assign(trace, {
      submissionCalls,
      ...(submissionCalls ? { textAfterSubmissionChars } : {}),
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
