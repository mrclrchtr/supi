// Jev guidance — tells the model when a codemode script should classify with Jev.
//
// Pi's codemode description only points to the docs for `models`, so models judge many items
// themselves or with keyword heuristics. With this rule and reference Sonnet 5.5 calls
// `models.classify` in every run of a classification task, without them in none
// (docs/ops/tool-fallback-bench.md, "The Jev rule"). The patch changes only the system prompt,
// leaves Pi's own codemode rule in place, and never registers `codemode`.
//
// Rules that replaced Pi's codemode rule made scripts return more and cost more ("Results on
// codemode" in the same document), so the package no longer ships them.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { warnIfForcedPromptHides } from "./forced-prompt.ts";

/** Rule appended to the `codemode` rules while Jev has credentials; it needs the reference. */
export const JEV_GUIDELINE =
  "Use Jev through codemode `models.classify` for semantic judgments over many items: when you are about to write a regex or keyword heuristic for a meaning-based decision (intent, friction, flakiness, relevance), or to label, triage, filter, rank, or score about 10 or more items such as log lines, test failures, issues, session messages, or search hits, including when this is only an intermediate step of a larger task or a follow-up question about items you already classified. Extract and parse the items with tools first (for example tools.bash output parsed as JSON), drop exact non-candidates in code, then classify the rest in the same script. Do not use Jev for exact facts, counting, arithmetic, or single obvious judgments; regex stays fine for exact strings and as a recall cross-check after classification.";

/** The Jev model the reference names; the reference is added only while it has credentials. */
const JEV_MODEL = { provider: "openrouter", id: "~typesafe/jev-latest" } as const;

/** Name of the system prompt section that carries {@link JEV_REFERENCE}. */
export const JEV_SECTION = "jev_classification";

/** Short `models.classify` reference; Pi wraps it in `<jev_classification>` at the prompt end. */
export const JEV_REFERENCE = `Reference for \`models.classify\` in codemode scripts. For text classification it replaces the codemode docs; read them for other model APIs.

Jev is a fast, cheap, calibrated classifier. Call it once per item with only the excerpt and context that decide the item, never secrets:
\`\`\`js
const r = await models.classify(
  { provider: "${JEV_MODEL.provider}", id: "${JEV_MODEL.id}" },
  { state: { text }, questions: { kind: { type: "choice", instructions: "Full question", criteria: { bug: "…", request: "…", other: "None fits" } } } },
);
// r.stopReason === "stop" ? r.answers.kind : count the item as failed; errors resolve, never throw
\`\`\`
- Answers: choice → { choice, probabilities, confidence }; bool (criteria { true, false }) → { probability } of true; score (criteria: levels, lowest first) → { score, confidence }, a fractional zero-based level.
- Ask every question about an item in one call. Question IDs are not sent, so instructions must be complete.
- At most four calls run at once; Promise.allSettled over all items is fine.
- Return the failure count with one sample errorMessage and keep confidences; review low-confidence answers yourself.`;

/** Whether the Jev model is in the catalog and its provider has configured credentials. */
function isJevAvailable(ctx: ExtensionContext): boolean {
  const registry = ctx.modelRegistry;
  return (
    registry.findOfType("classifier", JEV_MODEL.provider, JEV_MODEL.id) !== undefined &&
    registry.getProviderAuthStatus(JEV_MODEL.provider).configured
  );
}

/**
 * Register hooks that patch the prompt while `codemode` is selected and
 * `openrouter/~typesafe/jev-latest` has credentials, checked once per `session_start`:
 * {@link JEV_GUIDELINE} follows the rules of `codemode`, and the `<jev_classification>` section
 * adds {@link JEV_REFERENCE}. Never registers or activates `codemode`. Repeated registrations in
 * one session are harmless.
 *
 * Records a warning Debug event when a forced prompt hides the rule or the reference.
 */
export function registerJevGuidance(pi: ExtensionAPI): void {
  let jevAvailable = false;

  pi.on("session_start", (_event, ctx) => {
    jevAvailable = isJevAvailable(ctx);
  });

  pi.on("before_agent_start", (event, ctx) => {
    const options = event.systemPromptOptions;
    if (!jevAvailable || !options.selectedTools.includes("codemode")) {
      delete options.sections[JEV_SECTION];
      return;
    }

    const rules = options.toolGuidelines.codemode ?? [];
    options.toolGuidelines.codemode = rules;
    if (!rules.includes(JEV_GUIDELINE)) rules.push(JEV_GUIDELINE);
    options.sections[JEV_SECTION] = JEV_REFERENCE;

    const visible = options.hiddenTools.includes("codemode") ? [] : [JEV_GUIDELINE];
    warnIfForcedPromptHides(options, [...visible, JEV_REFERENCE], {
      category: "jev-guidance",
      cwd: ctx.cwd,
      data: { tools: ["codemode"] },
    });
  });
}
