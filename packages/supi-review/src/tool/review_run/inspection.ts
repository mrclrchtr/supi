import { isAbsolute, relative, resolve, sep } from "node:path";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { AgentRunSessionView } from "@mrclrchtr/supi-agent-runtime/api";
import { literalPathspec, runGit } from "../../git-command.ts";
import type { ReviewerInvocation } from "../../types.ts";

/** Shared concise guidance for current Target Evidence accepted during investigation. */
export const CURRENT_TARGET_EVIDENCE_GUIDANCE =
  "Use native read on an indexed regular file in the frozen after state (a changed file in change mode), or native grep with that file as path and a matching line. In change mode you can also read +/- lines in the saved target diff, not just headers. Symlinks, bootstrap outputs, metadata, arbitrary shell output such as sed or git status, and history from earlier review rounds do not count.";

/** Safe parent-facing reason when a Reviewer Session terminates for missing Target Evidence. */
export const MISSING_TARGET_EVIDENCE_FAILURE_REASON = `Reviewer Session produced no current Target Evidence. ${CURRENT_TARGET_EVIDENCE_GUIDANCE}`;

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
  if (/^(?:~|file:)/.test(path)) return undefined;
  const file = relative(invocation.cwd, resolve(invocation.cwd, path)).split(sep).join("/");
  if (invocation.task.mode === "change") {
    if (file === invocation.targetDiffPath) return { tool, patch: true };
    if (
      !invocation.snapshot.changes.some((change) => change.path === file) &&
      !invocation.verificationDelta?.changes.some((change) => change.path === file)
    )
      return undefined;
  }
  if (!file || isAbsolute(file) || /^(?:\.\.|\.git)(?:\/|$)/.test(file)) return undefined;
  return { tool, patch: false, file };
}

/** Only this exact frozen predecessor comparison is additional Git evidence during verification. */
export function verificationDiffCommand(fromCommit: string) {
  return `git diff --cached ${fromCommit} --`;
}

/** Accept the packet's Git commands, never shell pipelines or inventory flags. */
function targetCommand(invocation: ReviewerInvocation, command: unknown): Inspection | undefined {
  if (invocation.task.mode !== "change" || typeof command !== "string") return undefined;
  const { target, changes } = invocation.snapshot;
  const diff = target.includeUncommittedChanges
    ? "git diff HEAD"
    : `git diff ${target.fromCommit} ${target.toCommit}`;
  if (
    (invocation.verificationDelta &&
      command === verificationDiffCommand(invocation.verificationDelta.fromCommit)) ||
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

/** Read a packet or continuation prompt from its native Pi entry. */
export function userPrompt(entry: SessionEntry): string | undefined {
  if (entry.type !== "message" || entry.message.role !== "user") return undefined;
  const content = entry.message.content;
  return typeof content === "string"
    ? content
    : content.find((block) => block.type === "text")?.text;
}

/** A model switch changes the rebuilt packet text, but not the original inspection boundary. */
function evidencePacket(invocation: ReviewerInvocation): string {
  const resume = invocation.resume;
  if (!resume) return invocation.prompt;
  const entry = resume.context.entries.find((candidate) => candidate.id === resume.packetEntryId);
  return (entry && userPrompt(entry)) ?? invocation.prompt;
}

/** Locate the current Reviewer Packet even when compaction retained or summarized history. */
function currentPacketIndex(prompt: string, messages: AgentRunSessionView["messages"]): number {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role === "user" && retainedPacket(message.content, prompt)) return index;
  }
  return -1;
}

/**
 * Messages at or after the current Reviewer Packet are current-run evidence only. The runtime
 * appends the current packet after restored history, so the last matching packet belongs to this
 * run even when a restored packet has identical content. Compaction keeps a contiguous suffix, so
 * a compaction that removed the packet also removed all earlier history before it; without a
 * packet or a compaction summary, fail closed instead of counting restored history.
 */
function currentRunMessages(
  invocation: ReviewerInvocation,
  messages: AgentRunSessionView["messages"],
): AgentRunSessionView["messages"] {
  if (!invocation.context) return messages;
  const packet = currentPacketIndex(evidencePacket(invocation), messages);
  if (packet >= 0) return messages.slice(packet);
  return messages.some((message) => message.role === "compactionSummary") ? messages : [];
}

/** Whether retained messages before a submission call prove current Target Evidence. */
export async function hasEvidenceBeforeSubmission(
  invocation: ReviewerInvocation,
  messages: AgentRunSessionView["messages"],
  callId: string,
): Promise<boolean> {
  // A restored call can reuse the pending id before the current call appears in the view.
  const current = currentRunMessages(invocation, messages);
  let submission = -1;
  for (let index = current.length - 1; index >= 0; index--) {
    const message = current[index];
    if (
      message?.role === "assistant" &&
      Array.isArray(message.content) &&
      message.content.some(
        (block) => block?.type === "toolCall" && (block as { id?: string }).id === callId,
      )
    ) {
      submission = index;
      break;
    }
  }
  return deliveredTargetEvidence(
    invocation,
    submission < 0 ? current : current.slice(0, submission),
  );
}

/** Inspect retained, provider-visible results. Neither a request nor an error proves delivery. */
export async function hasTargetEvidence(
  invocation: ReviewerInvocation,
  messages: AgentRunSessionView["messages"],
): Promise<boolean> {
  return deliveredTargetEvidence(invocation, currentRunMessages(invocation, messages));
}

async function deliveredTargetEvidence(
  invocation: ReviewerInvocation,
  messages: AgentRunSessionView["messages"],
): Promise<boolean> {
  const calls = new Map<string, Inspection>();
  const files = new Set<string>();
  for (const message of messages) {
    if (
      message.role === "user" &&
      invocation.packetContainsTarget &&
      retainedPacket(message.content, evidencePacket(invocation))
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
