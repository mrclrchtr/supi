import type { AssistantMessageEvent } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isDebugRegistryEnabled, recordDebugEvent } from "@mrclrchtr/supi-core/debug";
import type { ReviewRecoveryTerminalState } from "./child-tools.ts";
import type { TraceIdentity } from "./provider-trace.ts";

interface Submission {
  index: number;
  start: number;
  text: number;
  thinking: number;
  trigger?: ReviewRecoveryTerminalState["guardTrigger"];
}

/** The tool name can arrive late. Waiting for toolcall_end can require the entire stream to finish. */
function submissionIndex(event: AssistantMessageEvent) {
  if (event.type !== "toolcall_start" && event.type !== "toolcall_delta") return;
  const block = event.partial.content[event.contentIndex];
  if (block?.type === "toolCall" && block.name === "submit_review") return event.contentIndex;
}

function observe(submission: Submission, event: AssistantMessageEvent, index?: number) {
  if (index !== undefined && index !== submission.index) return "duplicate_submission";
  if (event.type === "thinking_delta") submission.thinking += event.delta.length;
  if (event.type === "text_delta") {
    submission.text += event.delta.length;
    if (/\S/.test(event.delta)) return "text_after_submission";
  }
}

/** Deltas preserve arrival order even when Pi coalesces text into an earlier block. */
export function registerSubmissionGuard(
  pi: ExtensionAPI,
  terminal: ReviewRecoveryTerminalState,
  identity?: TraceIdentity,
) {
  let current: Submission | undefined;
  let lastEvent: number | undefined;
  const trace = process.env.SUPI_REVIEW_PROVIDER_TRACE === "1" && isDebugRegistryEnabled();
  if (trace)
    pi.on("provider_stream_event", () => {
      lastEvent = performance.now();
    });

  function report(ctx: ExtensionContext, submission: Submission) {
    if (!trace || !isDebugRegistryEnabled()) return;
    const now = performance.now();
    recordDebugEvent({
      source: "supi-review",
      category: "review-submission-guard",
      level: "debug",
      message: "Reviewer submission stream",
      data: {
        ...(identity
          ? { runKey: identity.runKey, taskId: identity.taskId, batchId: identity.batchId }
          : {}),
        ...(ctx.model ? { modelId: `${ctx.model.provider}/${ctx.model.id}` } : {}),
        ...(submission.trigger
          ? { trigger: submission.trigger, action: "abort_requested" }
          : { action: "observed" }),
        submissionDurationMs: Math.round(now - submission.start),
        ...(lastEvent !== undefined ? { streamIdleMs: Math.round(now - lastEvent) } : {}),
        textAfterSubmissionChars: submission.text,
        thinkingAfterSubmissionChars: submission.thinking,
      },
    });
  }

  pi.on("message_start", ({ message }) => {
    if (message.role !== "assistant") return;
    current = undefined;
    lastEvent = undefined;
  });
  pi.on("message_update", ({ assistantMessageEvent: event }, ctx) => {
    if (current?.trigger || terminal.choice || ctx.signal?.aborted) return;
    const index = submissionIndex(event);
    if (!current && index !== undefined)
      current = { index, start: performance.now(), text: 0, thinking: 0 };
    if (!current) return;
    current.trigger = observe(current, event, index);
    if (!current.trigger) return;
    // Never cancel the containing run: its bounded continuation owns recovery.
    terminal.guardTrigger ??= current.trigger;
    ctx.abort();
    report(ctx, current);
  });
  pi.on("message_end", ({ message }, ctx) => {
    if (message.role !== "assistant") return;
    if (current && !current.trigger) report(ctx, current);
    current = undefined;
  });
}
