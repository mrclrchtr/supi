// Codemode guidance — replaces Pi's codemode prompt rule and adds a short Jev reference.
//
// Pi's single codemode rule ("batch independent tool calls …") sends models into codemode for
// calls that need no script, and its description only points to the docs for `models`, so models
// fall back to regex heuristics instead of the Jev classifier. The patch changes only the system
// prompt and never registers `codemode`: it applies while Pi's own codemode is selected.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { recordDebugEvent, truncateDebugIdentity } from "@mrclrchtr/supi-core/debug";
import { warnIfForcedPromptHides } from "./forced-prompt.ts";

/**
 * Pi's codemode prompt guidelines — @earendil-works/pi-coding-agent 1.3.0, unchanged in 1.7.0.
 * Source: dist/extensions/codemode/tool.js, codemodeToolSystemPromptContribution.guidelines.
 * The patch removes exactly these rules; update them only after reviewing upstream changes.
 */
export const UPSTREAM_PROMPT_GUIDELINES = [
  "Use codemode to batch independent tool calls (Promise.allSettled), chain them, or filter large output, instead of many separate calls.",
];

/** Rules that replace {@link UPSTREAM_PROMPT_GUIDELINES} in the `codemode` rules. */
export const CODEMODE_GUIDELINES = [
  "For verbose sources (logs, large documents or API responses, broad searches), use codemode as a reduction boundary: fetch or search with the needed tools, filter or aggregate inside the script, and return only decision-relevant excerpts with source/line/section references. Keep full results in-script unless a later judgment genuinely needs them.",
  "Use codemode to chain related tool calls when intermediate results determine subsequent arguments or execution, or to call tools exposed only through codemode. Return evidence to the assistant when the next step requires judgment.",
  "For a standalone directly available tool call that needs no processing, call the tool directly. Do not use codemode solely to batch independent directly available calls; invoke those directly or through the parallel tool.",
  "Check tool-specific success fields before consuming results, such as bash exit_code and MCP isError. Prefer MCP structuredContent when present; otherwise use relevant content blocks. Emit the evidence needed for the next decision, preserving errors and uncertainty, without duplicating structured and text representations.",
];

/** Rule after {@link CODEMODE_GUIDELINES} while Jev has credentials; it needs the reference. */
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

function warnUpstreamChange(ctx: ExtensionContext): void {
  const message =
    "Codemode guidance: Pi's codemode prompt guidelines changed since the snapshot in " +
    "@mrclrchtr/supi-pi-patches (src/codemode-guidance.ts). Pi's rules stay next to the SuPi rules " +
    "until the snapshot is updated.";
  if (ctx.hasUI) {
    ctx.ui.notify(message, "warning");
    return;
  }
  // Without a UI (Agent Runs, print mode) a console warning would corrupt the parent's output.
  recordDebugEvent({
    source: "supi-pi-patches",
    level: "warning",
    category: "codemode-guidance",
    message: "Pi's codemode prompt guidelines changed since the snapshot",
    cwd: truncateDebugIdentity(ctx.cwd),
  });
}

/**
 * Register hooks that patch the prompt while `codemode` is selected: {@link CODEMODE_GUIDELINES}
 * replace Pi's codemode rules. While `openrouter/~typesafe/jev-latest` has credentials, checked
 * once per `session_start`, {@link JEV_GUIDELINE} follows them and the `<jev_classification>`
 * section adds {@link JEV_REFERENCE}.
 * Never registers or activates `codemode`. Repeated registrations in one session are harmless.
 *
 * When Pi's rules differ from {@link UPSTREAM_PROMPT_GUIDELINES}, Pi's rules stay in place and the
 * patch warns once per session: a UI notification, or a warning Debug event without a UI.
 */
export function registerCodemodeGuidance(pi: ExtensionAPI): void {
  let jevAvailable = false;
  let warned = false;

  pi.on("session_start", (_event, ctx) => {
    jevAvailable = isJevAvailable(ctx);
    warned = false;
  });

  pi.on("before_agent_start", (event, ctx) => {
    const options = event.systemPromptOptions;
    if (!options.selectedTools.includes("codemode")) return;

    const rules = options.toolGuidelines.codemode ?? [];
    const upstreamKnown = UPSTREAM_PROMPT_GUIDELINES.some((rule) => rules.includes(rule));
    const kept = rules.filter((rule) => !UPSTREAM_PROMPT_GUIDELINES.includes(rule));
    const ours = jevAvailable ? [...CODEMODE_GUIDELINES, JEV_GUIDELINE] : CODEMODE_GUIDELINES;
    const added = ours.filter((rule) => !kept.includes(rule));
    // Ours replace Pi's rule in its place, before rules other patches appended.
    options.toolGuidelines.codemode = [...added, ...kept];
    if (!upstreamKnown && added.length > 0 && !warned) {
      warned = true;
      warnUpstreamChange(ctx);
    }

    const visible = options.hiddenTools.includes("codemode") ? [] : [...ours];
    if (jevAvailable) {
      options.sections[JEV_SECTION] = JEV_REFERENCE;
      visible.push(JEV_REFERENCE);
    }
    warnIfForcedPromptHides(options, visible, {
      category: "codemode-guidance",
      cwd: ctx.cwd,
      data: { jevReference: jevAvailable },
    });
  });
}
