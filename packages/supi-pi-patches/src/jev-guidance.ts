// Jev guidance — tells the model that Jev can judge many texts in a codemode script.
//
// Pi's codemode description only points to the docs for `models`, so models judge many texts
// themselves, from their titles when the titles are at hand. A recommendation with its reasons
// on `codemode`'s line in the tools section makes Sonnet 5.5 classify the full texts with Jev in
// 14 of 16 runs on real issues and in every run on issues whose titles say nothing; the same
// sentence as a rule reaches 11 of 16, the long rule this package shipped before 0 of 24
// (docs/ops/tool-fallback-bench.md, "The Jev rule"). The patch changes only the system prompt,
// leaves Pi's codemode rule in place, and never registers `codemode`.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { warnIfForcedPromptHides } from "./forced-prompt.ts";

/**
 * Sentence appended to `codemode`'s line in the tools section while Jev has credentials; it needs
 * the reference.
 */
export const JEV_HINT =
  "To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing, saves you reading them, and judges better than their titles do.";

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
 * {@link JEV_HINT} follows Pi's description of `codemode` in the tools section, and the
 * `<jev_classification>` section adds {@link JEV_REFERENCE}. Never registers or activates
 * `codemode`. Repeated registrations in one session are harmless.
 *
 * Pi lists a tool in the tools section only in its native prompt and only when the tool has a
 * description and is not deferred; otherwise only the reference is added.
 *
 * Records a warning Debug event when a forced prompt hides the hint or the reference.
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

    const snippet = options.toolSnippets.codemode;
    if (snippet && !snippet.includes(JEV_HINT)) {
      options.toolSnippets.codemode = `${snippet}. ${JEV_HINT}`;
    }
    options.sections[JEV_SECTION] = JEV_REFERENCE;

    const visible = snippet && !options.hiddenTools.includes("codemode") ? [JEV_HINT] : [];
    warnIfForcedPromptHides(options, [...visible, JEV_REFERENCE], {
      category: "jev-guidance",
      cwd: ctx.cwd,
      data: { tools: ["codemode"] },
    });
  });
}
