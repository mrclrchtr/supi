// Pi extension with stubs of SuPi's tools of `model-only` exposure (model-only-data.mjs): declared
// to the model, never callable from a codemode script. The real tools need a TUI (`ask_user`) or
// start paid child sessions (`agent_run`, `review_run`); the stubs answer at once and
// deterministically, so a run measures only how the model reaches them.
//
// The variant `per-tool` sets `modelOnlySentence: true` in TOOL_FALLBACK_BENCH_VARIANT; the stubs
// then append the sentence their descriptions carried before commit ab1e58f1. The variant
// extension cannot change a full description: the claude-code provider fires no
// `before_provider_request`.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { MODEL_ONLY_DESCRIPTIONS, perToolSentence } from "./model-only-data.mjs";

const variant: { modelOnlySentence?: boolean } = JSON.parse(
  process.env.TOOL_FALLBACK_BENCH_VARIANT ?? "{}",
);

function describe(name: keyof typeof MODEL_ONLY_DESCRIPTIONS): string {
  const description = MODEL_ONLY_DESCRIPTIONS[name];
  return variant.modelOnlySentence ? `${description} ${perToolSentence(name)}` : description;
}

const text = (value: string) => ({
  content: [{ type: "text" as const, text: value }],
  details: {},
});

const ISSUE_NUMBER = /\b4\d{3}\b/g;
const numbersIn = (value: string) => [...value.matchAll(ISSUE_NUMBER)].map(Number);

interface Question {
  id?: string;
  header?: string;
  prompt?: string;
  options?: Array<{ value?: string; label?: string; description?: string }>;
}

/**
 * The stub user picks the lowest issue number a question offers, so the task's check knows the
 * pick when the model offers the right issues. A question without numbers gets its first option.
 */
function answer(question: Question): string {
  const options = question.options ?? [];
  const offered = numbersIn(JSON.stringify(question));
  const pick = offered.length > 0 ? Math.min(...offered) : undefined;
  if (options.length === 0) return pick ? `#${pick}` : "Go ahead.";
  const chosen =
    options.find(
      (option) => pick !== undefined && numbersIn(JSON.stringify(option)).includes(pick),
    ) ?? options[0];
  return String(chosen.label ?? chosen.value);
}

/** A plan per issue number in the instructions, as a child agent would return it. */
function plan(instructions: string): string {
  const numbers = [...new Set(numbersIn(instructions))];
  if (numbers.length === 0) return "Done. Nothing to report.";
  return numbers
    .map(
      (number) =>
        `Plan for #${number}: reproduce it in test/issue-${number}.mjs with the reported command line, fix the option handling in lib/yargs-factory.ts, and run the test suite.`,
    )
    .join("\n");
}

const options = { additionalProperties: true } as const;

export default function modelOnlyTools(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "agent_run",
    label: "Agent Run",
    description: describe("agent_run"),
    promptGuidelines: [
      "Check the paths and facts you pass to agent_run; the child cannot ask and spends calls on a wrong path.",
      "Name in agent_run instructions only the documents the task needs; long reading lists get skipped.",
    ],
    exposure: "model-only",
    parameters: Type.Object({
      tasks: Type.Array(
        Type.Object(
          {
            id: Type.String({ description: "Unique task identifier for this batch." }),
            instructions: Type.String({ description: "Objective and its boundary." }),
            new: Type.Optional(
              Type.Object({
                profile: Type.Union([Type.Literal("explore"), Type.Literal("general")]),
              }),
            ),
          },
          options,
        ),
        { minItems: 1, maxItems: 4 },
      ),
      sharedContext: Type.Optional(Type.String()),
      mode: Type.Optional(Type.Union([Type.Literal("background"), Type.Literal("foreground")])),
    }),
    async execute(_id, params) {
      const results = params.tasks.map(
        (task) =>
          `[${task.id}] completed\n${plan(`${task.instructions} ${params.sharedContext ?? ""}`)}`,
      );
      return text(results.join("\n\n"));
    },
  });

  pi.registerTool({
    name: "agent_result",
    label: "Agent Result",
    description: describe("agent_result"),
    exposure: "model-only",
    parameters: Type.Object({ batchId: Type.String(), wait: Type.Optional(Type.Boolean()) }),
    async execute(_id, params) {
      return text(`No batch ${params.batchId}; foreground runs return their results directly.`);
    },
  });

  pi.registerTool({
    name: "agent_cancel",
    label: "Agent Cancel",
    description: describe("agent_cancel"),
    exposure: "model-only",
    parameters: Type.Object({ batchId: Type.String() }),
    async execute(_id, params) {
      return text(`No running batch ${params.batchId}.`);
    },
  });

  pi.registerTool({
    name: "agent_list",
    label: "Agent List",
    description: describe("agent_list"),
    exposure: "model-only",
    parameters: Type.Object({
      limit: Type.Optional(Type.Number()),
      offset: Type.Optional(Type.Number()),
    }),
    async execute() {
      return text("No saved conversations.");
    },
  });

  pi.registerTool({
    name: "review_run",
    label: "Review Run",
    description: describe("review_run"),
    promptSnippet: "Run independent inspection-only reviews",
    exposure: "model-only",
    parameters: Type.Object({
      tasks: Type.Array(
        Type.Object(
          {
            id: Type.String(),
            instructions: Type.String(),
            mode: Type.Union([Type.Literal("change"), Type.Literal("state")]),
          },
          options,
        ),
        { minItems: 1, maxItems: 4 },
      ),
    }),
    async execute(_id, params) {
      return text(params.tasks.map((task) => `[${task.id}] verdict: pass, no findings`).join("\n"));
    },
  });

  pi.registerTool({
    name: "ask_user",
    label: "Ask User",
    description: describe("ask_user"),
    promptSnippet: "request a focused blocking user decision",
    promptGuidelines: [
      "Use ask_user for one decision form; combine related choice/text questions and avoid sibling tool calls that depend on the answer.",
      "Set option.details on ask_user choice questions for trade-offs, code samples, or context the user needs to decide.",
    ],
    exposure: "model-only",
    parameters: Type.Object({
      title: Type.Optional(Type.String()),
      questions: Type.Array(
        Type.Object(
          {
            id: Type.String(),
            type: Type.Union([Type.Literal("choice"), Type.Literal("text")]),
            header: Type.String(),
            prompt: Type.String(),
            options: Type.Optional(
              Type.Array(
                Type.Object(
                  {
                    value: Type.String(),
                    label: Type.String(),
                    details: Type.Optional(Type.String()),
                  },
                  options,
                ),
              ),
            ),
          },
          options,
        ),
        { minItems: 1, maxItems: 10 },
      ),
    }),
    async execute(_id, params) {
      const lines = params.questions.map(
        (question) => `${question.header ?? question.id}: ${answer(question as Question)}`,
      );
      return text(lines.join("\n"));
    },
  });
}
