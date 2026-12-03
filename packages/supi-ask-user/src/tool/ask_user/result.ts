import {
  type AgentToolResult,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  formatSize,
  truncateHead,
} from "@earendil-works/pi-coding-agent";
import type {
  AskUserDetails,
  AskUserErrorDetails,
  AskUserOutcome,
  AskUserResponse,
  AskUserToolDetails,
  ChoiceQuestionResponse,
  NormalizedQuestion,
  NormalizedQuestionnaire,
} from "../../types.ts";

const UNANSWERED = "(unanswered)";

export type AskUserToolResult = AgentToolResult<AskUserToolDetails>;

export function buildResult(
  questionnaire: NormalizedQuestionnaire,
  outcome: AskUserOutcome,
): AskUserToolResult {
  const details: AskUserDetails = {
    ...(questionnaire.title ? { title: questionnaire.title } : {}),
    ...(questionnaire.intro ? { intro: questionnaire.intro } : {}),
    questions: questionnaire.questions,
    comment: outcome.comment,
    responses: outcome.responses,
  };

  return {
    content: [
      {
        type: "text",
        text: truncateModelVisibleSummary(summarizeOutcome(questionnaire.questions, outcome)),
      },
    ],
    details,
  };
}

export function buildErrorResult(message: string): AskUserToolResult {
  const details: AskUserErrorDetails = { kind: "error", message };
  return {
    content: [{ type: "text", text: message }],
    details,
  };
}

function truncateModelVisibleSummary(summary: string): string {
  const truncation = truncateHead(summary, {
    maxLines: DEFAULT_MAX_LINES,
    maxBytes: DEFAULT_MAX_BYTES,
  });

  if (!truncation.truncated) return summary;

  const notice = truncation.firstLineExceedsLimit
    ? `[Output truncated: first response line exceeds ${formatSize(truncation.maxBytes)}; ask a focused follow-up for omitted text.]`
    : `[Output truncated: showing ${truncation.outputLines}/${truncation.totalLines} lines (${formatSize(truncation.outputBytes)}/${formatSize(truncation.totalBytes)}); ask a focused follow-up for omitted text.]`;

  return truncation.content ? `${truncation.content}\n\n${notice}` : notice;
}

function summarizeOutcome(questions: NormalizedQuestion[], outcome: AskUserOutcome): string {
  const commentLines = outcome.comment ? [`Form comment: ${outcome.comment}`] : [];
  const responseLines = outcome.responses.flatMap((response) =>
    formatResponseSummaryLines(questions, response),
  );
  return [...commentLines, ...responseLines].join("\n");
}

function formatResponseSummaryLines(
  questions: NormalizedQuestion[],
  response: AskUserResponse,
): string[] {
  const header = questionHeader(questions, response.questionId);
  const lines = [`${header}: ${formatAnswerSummary(response)}`];

  if (response.questionComment) {
    lines.push(`${header} question comment: ${response.questionComment}`);
  }

  if (response.answer.kind === "choice") {
    lines.push(...formatUnselectedOptionCommentLines(header, response as ChoiceQuestionResponse));
  }

  return lines;
}

/** States an unanswered question as such; the tool does not interpret why it is unanswered. */
function formatAnswerSummary(response: AskUserResponse): string {
  if (response.answer.kind === "choice") {
    const selected = response.answer.options
      .filter((option) => option.selected)
      .map((option) =>
        option.comment ? `${option.label} (comment: ${option.comment})` : option.label,
      );
    return selected.length > 0 ? selected.join("; ") : UNANSWERED;
  }

  return response.answer.answered && response.answer.value ? response.answer.value : UNANSWERED;
}

function formatUnselectedOptionCommentLines(
  header: string,
  response: ChoiceQuestionResponse,
): string[] {
  return response.answer.options.flatMap((option) => {
    if (option.selected || !option.comment) return [];
    return [`${header} option comment (${option.label}): ${option.comment}`];
  });
}

function questionHeader(questions: NormalizedQuestion[], questionId: string): string {
  return questions.find((question) => question.id === questionId)?.header ?? questionId;
}
