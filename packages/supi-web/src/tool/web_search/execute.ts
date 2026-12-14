import type { AgentToolUpdateCallback, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { supiProjectTrustFor } from "@mrclrchtr/supi-core/config";
import { loadWebConfig } from "../../config.ts";
import { runBxContext } from "./bx.ts";
import { runExaSearch } from "./exa.ts";
import { validateWebSearchInput } from "./input.ts";
import { parseBxResponse } from "./parse.ts";
import { buildSearchResult, limitSearchOutput, type WebSearchResult } from "./result.ts";

/** Use the containing session's provider even when a child works in another directory. */
export function createWebSearchExecute(configCwd?: string) {
  // biome-ignore lint/complexity/useMaxParams: pi ToolDefinition.execute signature
  return async function execute(
    _toolCallId: string,
    params: unknown,
    signal: AbortSignal | undefined,
    onUpdate: AgentToolUpdateCallback<Record<string, unknown>> | undefined,
    ctx: ExtensionContext,
  ): Promise<WebSearchResult> {
    const input = validateWebSearchInput(params);
    onUpdate?.({
      content: [{ type: "text", text: "Searching the web..." }],
      details: { status: "searching" },
    });

    const cwd = configCwd ?? ctx.cwd;
    const trust = supiProjectTrustFor(cwd, ctx.isProjectTrusted());
    const { webSearchProvider } = loadWebConfig(cwd, trust);
    const parsed =
      webSearchProvider === "exa"
        ? await runExaSearch(input, signal)
        : parseBxResponse(
            await runBxContext(input, { cwd: ctx.cwd, ...(signal ? { signal } : {}) }),
          );
    // Enforce the requested limit even if the provider returns more sources.
    const sources =
      input.maxResults === undefined ? parsed.sources : parsed.sources.slice(0, input.maxResults);
    const output = await limitSearchOutput(sources);

    return buildSearchResult(sources, output);
  };
}

/** Search with the current session's Web settings. */
export const runWebSearch = createWebSearchExecute();
