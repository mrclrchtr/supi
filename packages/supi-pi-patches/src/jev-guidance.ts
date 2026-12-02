// Jev guidance — tells the model that a question over many texts is a classification for Jev.
//
// Pi's codemode description only points to the docs for `models`, so models judge many texts
// themselves, from their titles when the titles are at hand. One sentence on `codemode`'s line in
// the tools section that names such a question as a classification makes Sonnet 5.5 classify the
// full texts with Jev in 31 of 32 runs on real issues, and it stays silent on few texts. The
// same place with praise for Jev, or with doubt about an unread judgment, reaches 1 to 4 of 16;
// the long rule this package shipped first 0 of 24 (docs/ops/tool-fallback-bench/jev.md). The
// patch changes only the system prompt, leaves Pi's codemode rule in place, and never registers
// `codemode`.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { declarePromptSection } from "@mrclrchtr/supi-core/context";
import { warnIfForcedPromptHides } from "./forced-prompt.ts";

/**
 * Sentence appended to `codemode`'s line in the tools section while Jev has credentials; it needs
 * the reference.
 */
export const JEV_HINT =
  "Asking which of many texts are of a kind is a classification: run it with Jev (`models.classify`) on each full text in the codemode script that fetches them. It is fast and costs almost nothing.";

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
  declarePromptSection(JEV_SECTION, "supi-pi-patches");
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
