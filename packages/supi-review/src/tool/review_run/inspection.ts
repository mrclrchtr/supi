import { isAbsolute, relative, resolve, sep } from "node:path";
import type { AgentRunSessionView } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewerInvocation } from "../../types.ts";

type Message = AgentRunSessionView["messages"][number];
type Inspection = "read" | "patch" | "bash";

function targetRead(invocation: ReviewerInvocation, path: unknown): Inspection | undefined {
  if (typeof path !== "string") return undefined;
  const file = relative(invocation.cwd, resolve(invocation.cwd, path)).split(sep).join("/");
  if (invocation.task.mode === "change") {
    if (file === invocation.targetDiffPath) return "patch";
    return invocation.snapshot.changes.some((change) => change.path === file) ? "read" : undefined;
  }
  if (!file || isAbsolute(file) || /^(?:\.\.|\.git)(?:\/|$)/.test(file)) return undefined;
  return "read";
}

/** Recognize the packet's exact diff command, not arbitrary shell output or --stat. */
function targetDiff(invocation: ReviewerInvocation, command: unknown): boolean {
  if (invocation.task.mode !== "change") return false;
  const target = invocation.snapshot.target;
  return (
    command ===
    (target.includeUncommittedChanges
      ? "git diff HEAD"
      : `git diff ${target.fromCommit} ${target.toCommit}`)
  );
}

function recordCalls(
  invocation: ReviewerInvocation,
  message: Message,
  calls: Map<string, Inspection>,
): void {
  if (!Array.isArray(message.content)) return;
  for (const block of message.content) {
    if (block?.type !== "toolCall" || typeof block.id !== "string") continue;
    calls.delete(block.id);
    if (block.name === "read") {
      const kind = targetRead(invocation, block.arguments?.path);
      if (kind) calls.set(block.id, kind);
    } else if (block.name === "bash" && targetDiff(invocation, block.arguments?.command)) {
      calls.set(block.id, "bash");
    }
  }
}

function delivered(message: Message, kind: Inspection | undefined): boolean {
  if (!kind || message.isError !== false || !Array.isArray(message.content)) return false;
  if (message.toolName !== (kind === "bash" ? "bash" : "read")) return false;
  return message.content.some((block) => {
    if (block?.type !== "text" || typeof block.text !== "string" || !block.text.trim())
      return false;
    // A patch header alone can repeat the inventory without showing a change.
    return kind === "read" || /^[+-](?!\+\+ |-- )./m.test(block.text);
  });
}

function retainedPacket(content: unknown, prompt: string): boolean {
  return (
    content === prompt ||
    (Array.isArray(content) &&
      content.some((block) => block?.type === "text" && block.text === prompt))
  );
}

/** Inspect retained, provider-visible results. Neither a request nor an error proves delivery. */
export function hasTargetEvidence(
  invocation: ReviewerInvocation,
  messages: AgentRunSessionView["messages"],
): boolean {
  const calls = new Map<string, Inspection>();
  for (const message of messages) {
    if (
      message.role === "user" &&
      invocation.packetContainsTarget &&
      retainedPacket(message.content, invocation.prompt)
    )
      return true;
    if (message.role === "assistant") recordCalls(invocation, message, calls);
    if (
      message.role === "toolResult" &&
      typeof message.toolCallId === "string" &&
      delivered(message, calls.get(message.toolCallId))
    )
      return true;
  }
  return false;
}
