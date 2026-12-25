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
    if (!usable) return undefined;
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

/** Drop only the trailing failed turn and Pi's retry omissions, not edits to earlier evidence. */
function trimRetryTail(entries: SessionEntry[], start: number) {
  let i = entries.length - 1;
  while (i >= start) {
    const entry = entries[i];
    if (
      entry.type === "thinking_level_change" ||
      entry.type === "model_change" ||
      (entry.type === "message" && entry.message.role === "system")
    ) {
      i--;
      continue;
    }
    if (
      entry.type === "context_edit" &&
      entry.replacement === null &&
      entry.targetId === entries[i - 1]?.id
    ) {
      i--;
      continue;
    }
    if (
      entry.type !== "message" ||
      entry.message.role !== "assistant" ||
      entry.message.stopReason !== "error"
    )
      break;
    entries.length = i--;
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
  trimRetryTail(entries, start);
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
