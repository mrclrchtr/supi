import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { type NormalizedQuestion, normalizeQuestionnaire } from "@mrclrchtr/supi-ask-user/api";

/** Name of the Ask User tool, in the Plan Author's session and the Plan Critic's. */
export const ASK_USER_TOOL = "ask_user";

/**
 * The Plan Author's last answer: its text verbatim, plus the questions of the `ask_user` form the
 * user canceled to start the Plan Critique. `entryIndex` is the answer's position in the entries
 * it was read from.
 */
export type LastAnswer =
  | { kind: "text"; text: string; openQuestions?: string; entryIndex: number }
  | { kind: "refused"; message: string };

/** One session entry of the active branch. */
export type BranchEntry = ReturnType<
  ExtensionCommandContext["sessionManager"]["getBranch"]
>[number];
type MessageEntry = Extract<BranchEntry, { type: "message" }>;
type AgentMessage = MessageEntry["message"];
type AssistantMessage = Extract<AgentMessage, { role: "assistant" }>;

/**
 * Read the Plan Author's last answer from the entries of the active branch.
 *
 * Text blocks are joined without separators, as Pi's `getLastAssistantText()` does. An empty,
 * aborted message after a canceled `ask_user` form is skipped: canceling the
 * form is how the user starts a Plan Critique while the Plan Author waits for answers. The
 * form's questions are rendered separately: Plan Authors often name their open questions only
 * there, and the text merely announces them.
 */
export function readLastAnswer(entries: readonly BranchEntry[]): LastAnswer {
  const messageEntries = entries.filter((entry): entry is MessageEntry => entry.type === "message");
  const messages = messageEntries.map((entry) => entry.message);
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
  const openQuestions = formatAskUserCalls(message);
  const entryIndex = entries.indexOf(messageEntries[index] as MessageEntry);
  return { kind: "text", text, entryIndex, ...(openQuestions ? { openQuestions } : {}) };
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

/** Render the answer's `ask_user` calls as readable text; `undefined` when it made none. */
function formatAskUserCalls(message: AssistantMessage): string | undefined {
  const forms = message.content
    .filter((part) => part.type === "toolCall" && part.name === ASK_USER_TOOL)
    .map((part) => (part.type === "toolCall" ? formatAskUserForm(part.arguments) : ""))
    .filter((form) => form.length > 0);
  return forms.length > 0 ? forms.join("\n\n") : undefined;
}

/** Render the arguments of one `ask_user` call as readable text. */
export function formatAskUserForm(args: unknown): string {
  let questionnaire: ReturnType<typeof normalizeQuestionnaire>;
  try {
    questionnaire = normalizeQuestionnaire(args as Parameters<typeof normalizeQuestionnaire>[0]);
  } catch {
    // An invalid call still carries the Plan Author's questions; pass them on unformatted.
    return JSON.stringify(args, null, 2);
  }
  const lines: string[] = [];
  if (questionnaire.title) lines.push(`## ${questionnaire.title}`, "");
  if (questionnaire.intro) lines.push(questionnaire.intro, "");
  for (const question of questionnaire.questions) lines.push(...formatQuestion(question), "");
  return lines.join("\n").trimEnd();
}

function formatQuestion(question: NormalizedQuestion): string[] {
  const lines = [`### ${question.header}`, question.prompt];
  if (question.type === "text") {
    lines.push("Free-text answer.");
    if (question.recommendation) lines.push(`Recommendation: ${question.recommendation}`);
    return lines;
  }
  if (question.multi) lines.push("Several options may be selected.");
  question.options.forEach((option, index) => {
    const recommended = question.recommendedIndexes.includes(index) ? " (recommended)" : "";
    const description = option.description ? `: ${option.description}` : "";
    lines.push(`- ${option.label}${recommended}${description}`);
    if (option.details) lines.push(`  ${option.details.replaceAll("\n", "\n  ")}`);
  });
  return lines;
}
