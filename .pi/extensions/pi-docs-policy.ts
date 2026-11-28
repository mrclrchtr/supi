import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const STOCK_PI_DOCS_POLICY = `- Before implementing harness changes, read the relevant docs and examples in full, following related cross-references.`;
const SUPI_PI_DOCS_POLICY = `- Read relevant sections of pi .md files; follow links to related docs (e.g., tui.md for TUI API details) when needed for the task.`;

const DOCS_SECTION = /<docs>\n([\s\S]*?)\n<\/docs>/;

/**
 * Replaces Pi's generic documentation-reading policy with SuPi's evidence-scaled policy.
 *
 * Overrides the stock `docs` section through `systemPromptOptions.sections` instead of returning
 * `systemPrompt`: a returned prompt is forced for the whole run, so sections that later
 * `before_agent_start` handlers add (such as the `<shell>` section) would never reach the model.
 */
export default function piDocsPolicy(pi: ExtensionAPI): void {
  let warned = false;

  pi.on("before_agent_start", (event, ctx) => {
    const options = event.systemPromptOptions;
    // A custom system prompt intentionally replaces Pi's stock prompt, so there is nothing to override.
    if (options.customPrompt) return;

    const docs = DOCS_SECTION.exec(event.systemPrompt)?.[1];
    if (docs?.includes(STOCK_PI_DOCS_POLICY)) {
      // A custom section named after a built-in section replaces it in place.
      options.sections.docs = docs.replace(STOCK_PI_DOCS_POLICY, SUPI_PI_DOCS_POLICY);
      return;
    }
    if (docs?.includes(SUPI_PI_DOCS_POLICY) || warned) return;

    warned = true;
    ctx.ui.notify(
      "Pi docs policy override was not applied: the expected stock prompt text was not found. Review .pi/extensions/pi-docs-policy.ts.",
      "warning",
    );
  });
}
