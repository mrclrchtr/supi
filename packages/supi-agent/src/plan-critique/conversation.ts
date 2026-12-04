import { type ContinuedPlanCritic, PLAN_CRITIC_CHECKPOINT_TYPE } from "./checkpoint.ts";
import { ASK_USER_TOOL, type BranchEntry, formatAskUserForm } from "./last-answer.ts";

type MessageEntry = Extract<BranchEntry, { type: "message" }>;
type AgentMessage = MessageEntry["message"];

/**
 * Render the conversation that led to the Plan Author's last answer, as the Plan Critic's
 * background: the user's messages, the Plan Author's text, the Plan Author's `ask_user` forms with
 * the user's answers, and Pi's summaries of compacted or abandoned history. Tool calls, other tool
 * results, and thinking stay out: the Plan Critic gathers its own evidence.
 *
 * `entries` is the compaction-aware context of the active branch, and `answerIndex` the position
 * of the last answer in it; the answer itself is the plan and stays out. A continued Plan Critic
 * receives only what follows its checkpoint, without the framed critique it wrote itself. When
 * compaction removed the checkpoint, Pi's summary replaces the earlier part.
 *
 * Returns `undefined` when nothing remains.
 */
export function readConversation(
  entries: readonly BranchEntry[],
  answerIndex: number,
  continued: ContinuedPlanCritic | undefined,
): string | undefined {
  const blocks = entries
    .slice(conversationStart(entries, answerIndex, continued), answerIndex)
    .flatMap(renderEntry)
    .filter((block) => block.length > 0);
  return blocks.length > 0 ? blocks.join("\n\n") : undefined;
}

function conversationStart(
  entries: readonly BranchEntry[],
  answerIndex: number,
  continued: ContinuedPlanCritic | undefined,
): number {
  if (!continued) return 0;
  let checkpoint = -1;
  for (let index = answerIndex - 1; index >= 0; index--) {
    const entry = entries[index];
    if (
      entry?.type === "custom" &&
      entry.customType === PLAN_CRITIC_CHECKPOINT_TYPE &&
      (entry.data as { checkpointId?: unknown } | undefined)?.checkpointId ===
        continued.checkpointId
    ) {
      checkpoint = index;
      break;
    }
  }
  if (checkpoint < 0) return 0;
  // The framed critique directly follows its checkpoint; the Plan Critic wrote it.
  const critique = entries.findIndex(
    (entry, index) => index > checkpoint && entry.type === "message",
  );
  const next = entries[critique];
  return next?.type === "message" && next.message.role === "user" ? critique + 1 : checkpoint + 1;
}

function renderEntry(entry: BranchEntry): string[] {
  if (entry.type === "compaction") return [tag("summary_of_earlier_conversation", entry.summary)];
  if (entry.type === "branch_summary") return [tag("summary_of_abandoned_branch", entry.summary)];
  if (entry.type !== "message") return [];
  return renderMessage(entry.message);
}

function renderMessage(message: AgentMessage): string[] {
  if (message.role === "user") return [tag("user", contentText(message.content))];
  if (message.role === "assistant") {
    const blocks = [tag("plan_author", contentText(message.content))];
    for (const part of message.content) {
      if (part.type === "toolCall" && part.name === ASK_USER_TOOL) {
        blocks.push(tag("plan_author_form", formatAskUserForm(part.arguments)));
      }
    }
    return blocks.filter((block) => block.length > 0);
  }
  if (message.role === "toolResult" && message.toolName === ASK_USER_TOOL) {
    return [tag("user_form_answers", contentText(message.content))];
  }
  return [];
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: { type?: string; text?: string }) =>
      part.type === "text" ? (part.text ?? "") : part.type === "image" ? "[image]" : "",
    )
    .join("");
}

/** Wrap non-empty text in one tag; empty text yields an empty string that callers drop. */
function tag(name: string, text: string): string {
  return text.trim() ? `<${name}>\n${text.trim()}\n</${name}>` : "";
}
