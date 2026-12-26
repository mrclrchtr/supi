import { isAbsolute, relative, sep } from "node:path";
import { buildSessionProjection, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { type AgentRunContext, cloneAgentRunContext } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewerInvocation, ReviewInspectionResume } from "../../types.ts";
import { userPrompt } from "./inspection.ts";
import { RECOVERY_PROMPT } from "./recovery.ts";

function branch(context: AgentRunContext): SessionEntry[] {
  const byId = new Map(context.entries.map((entry) => [entry.id, entry]));
  const entries: SessionEntry[] = [];
  let entry = context.leafId ? byId.get(context.leafId) : undefined;
  while (entry) {
    entries.push(entry);
    entry = entry.parentId ? byId.get(entry.parentId) : undefined;
  }
  return entries.reverse();
}

type Message = Extract<SessionEntry, { type: "message" }>["message"];

function replayedCalls(message: Message) {
  if (
    message.role !== "assistant" ||
    message.stopReason === "error" ||
    message.stopReason === "aborted"
  )
    return [];
  return message.content.filter((block) => block.type === "toolCall");
}

/** Validate the provider-visible groups too: compaction and context edits can omit messages. */
function completeToolGroups(messages: readonly Message[]): boolean {
  const pending = new Map<string, string>();
  for (const message of messages) {
    if (message.role === "toolResult") {
      if (pending.get(message.toolCallId) !== message.toolName) return false;
      pending.delete(message.toolCallId);
      continue;
    }
    // Pi holds system messages until results arrive and never replays failed assistant turns.
    if (message.role === "system") continue;
    if (pending.size) return false;
    const calls = replayedCalls(message);
    for (const call of calls) pending.set(call.id, call.name);
    if (pending.size !== calls.length) return false;
  }
  return pending.size === 0;
}

/** Check both native ancestry and that inspection work survives Pi's compaction projection. */
export function parseInspectionResume(value: unknown): ReviewInspectionResume | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    !("context" in value) ||
    !("packetEntryId" in value) ||
    typeof value.packetEntryId !== "string" ||
    !("followUp" in value) ||
    typeof value.followUp !== "boolean"
  )
    return undefined;
  try {
    const context = cloneAgentRunContext(value.context as AgentRunContext);
    const entries = branch(context);
    const packet = entries.findIndex(
      (entry) => entry.id === value.packetEntryId && userPrompt(entry),
    );
    if (packet < 0) return undefined;
    const current = entries.slice(packet + 1);
    if (current.some((entry) => userPrompt(entry) === RECOVERY_PROMPT)) return undefined;
    const ids = new Set(current.map((entry) => entry.id));
    const projection = buildSessionProjection(entries, context.leafId);
    const usable = projection.entries.some(
      ({ sourceEntry, messages }) =>
        ids.has(sourceEntry.id) &&
        messages.some(
          (message) =>
            message.role === "toolResult" && !message.isError && message.content.length > 0,
        ),
    );
    if (!usable || !completeToolGroups(projection.entries.flatMap((entry) => entry.messages)))
      return undefined;
    return { context, packetEntryId: value.packetEntryId, followUp: value.followUp };
  } catch {
    return undefined;
  }
}

/** Make this workspace's absolute read paths portable once, before the workspace disappears. */
function portablePaths(entry: SessionEntry, invocation: ReviewerInvocation): void {
  if (entry.type !== "message" || entry.message.role !== "assistant") return;
  for (const block of entry.message.content) {
    if (block.type !== "toolCall" || (block.name !== "read" && block.name !== "grep")) continue;
    const path = block.arguments.path;
    if (typeof path !== "string" || !isAbsolute(path)) continue;
    const file = relative(invocation.cwd, path).split(sep).join("/");
    if (file === invocation.targetDiffPath || (!isAbsolute(file) && !/^\.\.(?:\/|$)/.test(file))) {
      block.arguments.path = file;
    }
  }
}

function retryMetadata(entry: SessionEntry, previous?: SessionEntry): boolean {
  return (
    entry.type === "usage" ||
    entry.type === "thinking_level_change" ||
    entry.type === "model_change" ||
    (entry.type === "message" && entry.message.role === "system") ||
    (entry.type === "context_edit" && entry.replacement === null && entry.targetId === previous?.id)
  );
}

/** Drop interrupted turns atomically, never synthesizing results or undoing earlier evidence edits. */
function trimInterruptedTail(entries: SessionEntry[], start: number) {
  const results: Message[] = [];
  for (let i = entries.length - 1; i >= start; i--) {
    const entry = entries[i];
    if (retryMetadata(entry, entries[i - 1])) continue;
    if (entry.type !== "message") break;
    const message = entry.message;
    if (message.role === "toolResult") {
      results.push(message);
      continue;
    }
    if (message.role !== "assistant") break;
    if (
      !["error", "aborted", "pending", "deferred"].includes(message.stopReason) &&
      completeToolGroups([message, ...results])
    )
      break;
    entries.length = i;
    results.length = 0;
  }
}

/** Cut the active native branch before submission-only instructions and the failed response. */
export function captureInspectionResume(
  invocation: ReviewerInvocation,
  context?: AgentRunContext,
): ReviewInspectionResume | undefined {
  if (!context) return undefined;
  const entries = branch(context);
  const inherited = new Set(invocation.context?.entries.map((entry) => entry.id));
  const start = entries.findIndex((entry) => !inherited.has(entry.id));
  if (start < 0) return undefined;
  const recovery = entries.findIndex(
    (entry, index) => index >= start && userPrompt(entry) === RECOVERY_PROMPT,
  );
  if (recovery >= 0) entries.length = recovery;
  const packetEntryId =
    invocation.resume?.packetEntryId ??
    entries.find((entry, index) => index >= start && userPrompt(entry) === invocation.prompt)?.id;
  trimInterruptedTail(entries, start);
  const resume = parseInspectionResume({
    context: { entries, leafId: entries.at(-1)?.id },
    packetEntryId,
    followUp: invocation.resume?.followUp ?? Boolean(invocation.context),
  });
  if (resume) {
    for (const entry of resume.context.entries.slice(start)) portablePaths(entry, invocation);
  }
  return resume;
}

/** Repeat the assignment only when compaction removed it; never replace the original evidence boundary. */
export function inspectionResumePrompt(resume: ReviewInspectionResume, packet: string): string {
  const projected = buildSessionProjection([...resume.context.entries], resume.context.leafId);
  const retained = projected.entries.some(
    (entry) => entry.sourceEntry.id === resume.packetEntryId && entry.messages.length,
  );
  return [
    "Resume the interrupted inspection of the same Review Task on the identical frozen target. This is not Submission Recovery or a new target.",
    "Continue unfinished work using the investigation tools. Only delivered evidence from this attempt counts; inspect any gaps. Use relative paths in the new workspace. Complete all remaining obligations within the original assessment scope before calling submit_review.",
    ...(retained ? [] : ["Original Reviewer Packet:", packet]),
  ].join("\n");
}
