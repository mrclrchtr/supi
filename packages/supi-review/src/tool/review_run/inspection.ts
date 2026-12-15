import { isAbsolute, relative, resolve, sep } from "node:path";
import type { AgentRunSessionView } from "@mrclrchtr/supi-agent-runtime/api";
import { literalPathspec, runGit } from "../../git-command.ts";
import { normalizeReviewPathArgument } from "../../review-path.ts";
import type { ReviewerInvocation } from "../../types.ts";

type Message = AgentRunSessionView["messages"][number];
interface Inspection {
  tool: "read" | "grep" | "bash";
  patch: boolean;
  file?: string;
}

/** Reject special Pi paths we cannot attribute to the workspace. */
function targetRead(
  invocation: ReviewerInvocation,
  tool: "read" | "grep",
  path: unknown,
): Inspection | undefined {
  if (typeof path !== "string") return undefined;
  const argument = normalizeReviewPathArgument(path);
  if (/^(?:~|file:)/.test(argument)) return undefined;
  const file = relative(invocation.cwd, resolve(invocation.cwd, argument)).split(sep).join("/");
  if (invocation.task.mode === "change") {
    if (file === invocation.targetDiffPath) return { tool, patch: true };
    if (!invocation.snapshot.changes.some((change) => change.path === file)) return undefined;
  }
  if (!file || isAbsolute(file) || /^(?:\.\.|\.git)(?:\/|$)/.test(file)) return undefined;
  return { tool, patch: false, file };
}

/** Accept the packet's Git commands, never shell pipelines or inventory flags. */
function targetCommand(invocation: ReviewerInvocation, command: unknown): Inspection | undefined {
  if (invocation.task.mode !== "change" || typeof command !== "string") return undefined;
  const { target, changes } = invocation.snapshot;
  const diff = target.includeUncommittedChanges
    ? "git diff HEAD"
    : `git diff ${target.fromCommit} ${target.toCommit}`;
  if (
    command === diff ||
    (command.startsWith(`${diff} -- `) && /^[\w./-]+$/.test(command.slice(diff.length + 4)))
  )
    return { tool: "bash", patch: true };
  const show = `git show ${target.fromCommit}:`;
  if (!command.startsWith(show)) return undefined;
  const file = command.slice(show.length);
  if (
    /^[\w./-]+$/.test(file) &&
    changes.some((change) => (change.previousPath ?? change.path) === file)
  )
    return { tool: "bash", patch: false };
  return undefined;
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
    let inspection: Inspection | undefined;
    if (block.name === "read" || block.name === "grep")
      inspection = targetRead(invocation, block.name, block.arguments?.path);
    else if (block.name === "bash")
      inspection = targetCommand(invocation, block.arguments?.command);
    if (inspection) calls.set(block.id, inspection);
  }
}

function delivered(message: Message, inspection: Inspection): boolean {
  if (
    message.isError !== false ||
    !Array.isArray(message.content) ||
    message.toolName !== inspection.tool
  )
    return false;
  return message.content.some((block) => {
    if (block?.type !== "text" || typeof block.text !== "string") return false;
    const text = block.text.trim();
    if (
      !text ||
      /^(?:Read image file \[|\[Line \d+ is .* exceeds |\[\d+ more lines in file\.)/.test(text)
    )
      return false;
    if (inspection.tool === "grep")
      return inspection.patch ? /:\d+: [+-](?!\+\+ |-- )./m.test(text) : /:\d+: \S/m.test(text);
    return !inspection.patch || /^[+-](?!\+\+ |-- )./m.test(text);
  });
}

/** The frozen index includes staged filesystem additions but not bootstrap output or symlink destinations. */
async function includesRegularFile(
  invocation: ReviewerInvocation,
  files: Set<string>,
): Promise<boolean> {
  if (!files.size) return false;
  try {
    const entries = await runGit(
      invocation.cwd,
      literalPathspec(["ls-files", "--stage", "-z", "--", ...files]),
      undefined,
      invocation.signal,
    );
    return entries
      .split("\0")
      .some((entry) => entry.startsWith("100") && files.has(entry.slice(entry.indexOf("\t") + 1)));
  } catch {
    return false;
  }
}

function retainedPacket(content: unknown, prompt: string): boolean {
  return (
    content === prompt ||
    (Array.isArray(content) &&
      content.some((block) => block?.type === "text" && block.text === prompt))
  );
}

/** Inspect retained, provider-visible results. Neither a request nor an error proves delivery. */
export async function hasTargetEvidence(
  invocation: ReviewerInvocation,
  messages: AgentRunSessionView["messages"],
): Promise<boolean> {
  const calls = new Map<string, Inspection>();
  const files = new Set<string>();
  for (const message of messages) {
    if (
      message.role === "user" &&
      invocation.packetContainsTarget &&
      retainedPacket(message.content, invocation.prompt)
    )
      return true;
    if (message.role === "assistant") recordCalls(invocation, message, calls);
    if (message.role !== "toolResult" || typeof message.toolCallId !== "string") continue;
    const inspection = calls.get(message.toolCallId);
    if (!inspection || !delivered(message, inspection)) continue;
    if (!inspection.file) return true;
    files.add(inspection.file);
  }
  return includesRegularFile(invocation, files);
}
