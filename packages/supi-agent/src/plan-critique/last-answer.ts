import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

const ASK_USER_TOOL = "ask_user";

/** The Plan Author's last answer: its text verbatim. */
export type LastAnswer = { kind: "text"; text: string } | { kind: "refused"; message: string };

type BranchEntry = ReturnType<ExtensionCommandContext["sessionManager"]["getBranch"]>[number];
type MessageEntry = Extract<BranchEntry, { type: "message" }>;
type AgentMessage = MessageEntry["message"];
type AssistantMessage = Extract<AgentMessage, { role: "assistant" }>;

/**
 * Read the Plan Author's last answer on the active branch.
 *
 * Text blocks are joined without separators, as Pi's `getLastAssistantText()` does. An empty,
 * aborted message after a canceled `ask_user` form is skipped: canceling the
 * form is how the user starts a Plan Critique while the Plan Author waits for answers.
 */
export function readLastAnswer(branch: readonly BranchEntry[]): LastAnswer {
  const messages = branch
    .filter((entry): entry is MessageEntry => entry.type === "message")
    .map((entry) => entry.message);
  const index = findAnswerIndex(messages);
  if (index === undefined) {
    return { kind: "refused", message: "There is no agent answer to critique yet." };
  }
  const message = messages[index] as AssistantMessage;
  if (message.stopReason === "aborted" || message.stopReason === "error") {
    return {
      kind: "refused",
      message: "The last agent answer is incomplete. Let the agent finish it first.",
    };
  }
  const text = message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
  if (!text.trim()) {
    return { kind: "refused", message: "The last agent answer has no text to critique." };
  }
  return { kind: "text", text };
}

function findAnswerIndex(messages: readonly AgentMessage[]): number | undefined {
  const last = findLastIndex(messages, messages.length - 1, (m) => m.role === "assistant");
  if (last === undefined) return undefined;
  const message = messages[last] as AssistantMessage;
  if (message.stopReason !== "aborted" || message.content.length > 0) return last;
  // A canceled ask_user form fails its call, and Pi then aborts the turn with an empty message.
  const failed = messages[last - 1];
  if (failed?.role !== "toolResult" || failed.toolName !== ASK_USER_TOOL || !failed.isError) {
    return last;
  }
  const caller = findLastIndex(
    messages,
    last - 2,
    (m) =>
      m.role === "assistant" &&
      m.content.some((part) => part.type === "toolCall" && part.id === failed.toolCallId),
  );
  return caller ?? last;
}

function findLastIndex(
  messages: readonly AgentMessage[],
  from: number,
  predicate: (message: AgentMessage) => boolean,
): number | undefined {
  for (let index = from; index >= 0; index--) {
    const message = messages[index];
    if (message && predicate(message)) return index;
  }
  return undefined;
}
