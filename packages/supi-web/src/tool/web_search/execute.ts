import type { AgentToolUpdateCallback, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { runBxContext } from "./bx.ts";
import { validateWebSearchInput } from "./input.ts";
import { parseBxResponse } from "./parse.ts";
import { buildSearchResult, limitSearchOutput, type WebSearchResult } from "./result.ts";

/** Execute one direct bx context search. */
// biome-ignore lint/complexity/useMaxParams: pi ToolDefinition.execute signature
export async function runWebSearch(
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

  const payload = await runBxContext(input, {
    cwd: ctx.cwd,
    ...(signal ? { signal } : {}),
  });
  const parsed = parseBxResponse(payload);
  // bx passes maxResults as the provider URL limit; enforce it here as well.
  const sources =
    input.maxResults === undefined ? parsed.sources : parsed.sources.slice(0, input.maxResults);
  const output = await limitSearchOutput(sources);

  return buildSearchResult(sources, output);
}
