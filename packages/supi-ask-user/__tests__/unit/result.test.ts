import { describe, expect, it } from "vitest";
import { buildResult } from "../../src/tool/ask_user/result.ts";
import type { AskUserOutcome, NormalizedQuestionnaire } from "../../src/types.ts";

describe("ask_user result formatting", () => {
  it("states an unanswered question in form order without interpreting it (#738)", () => {
    const questionnaire: NormalizedQuestionnaire = {
      questions: [
        {
          type: "choice",
          id: "write",
          header: "Write",
          prompt: "Write the three files as drafted?",
          options: [
            { value: "yes", label: "Yes" },
            { value: "edit", label: "Edit first" },
          ],
          multi: false,
          recommendedIndexes: [0],
        },
        { type: "text", id: "changes", header: "Changes", prompt: "Change requests" },
      ],
    };

    const result = buildResult(questionnaire, {
      comment: "Check file 2 again",
      responses: [
        {
          questionId: "write",
          answer: {
            kind: "choice",
            answered: true,
            options: [{ value: "yes", label: "Yes", selected: true }],
          },
        },
        { questionId: "changes", answer: { kind: "text", answered: false } },
      ],
    });

    expect(result.content).toEqual([
      {
        type: "text",
        text: "Form comment: Check file 2 again\nWrite: Yes\nChanges: (unanswered)",
      },
    ]);
  });

  it("truncates large model-visible summaries with a clear notice", () => {
    const questionnaire: NormalizedQuestionnaire = {
      questions: [
        {
          type: "text",
          id: "notes",
          header: "Notes",
          prompt: "What should the agent know?",
        },
      ],
    };
    const outcome: AskUserOutcome = {
      responses: [
        {
          questionId: "notes",
          answer: {
            kind: "text",
            answered: true,
            value: Array.from({ length: 2_100 }, (_, index) => `line ${index}`).join("\n"),
          },
        },
      ],
    };

    const result = buildResult(questionnaire, outcome);
    const text = result.content[0]?.type === "text" ? result.content[0].text : "";

    expect(text).toContain("Notes: line 0");
    expect(text).toContain("[Output truncated:");
    expect(text).toContain("ask a focused follow-up for omitted text");
    expect(text).not.toContain("line 2099");
  });
});
