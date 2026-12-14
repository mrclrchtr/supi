import {
  WEB_SEARCH_FRESHNESS_DAYS as DAYS,
  isValidIsoDate,
  type ValidWebSearchInput,
  WEB_SEARCH_MAX_RESULTS,
} from "./input.ts";
import type { ParsedWebSearchResponse, WebSearchSource } from "./parse.ts";

/** Translate validated freshness filters into Exa publication timestamps in UTC. */
function publicationWindow(freshness?: string) {
  if (!freshness) return {};
  if (Object.hasOwn(DAYS, freshness)) {
    const days = DAYS[freshness as keyof typeof DAYS];
    return { startPublishedDate: new Date(Date.now() - days * 86_400_000).toISOString() };
  }
  const [start, end] = freshness.split("to");
  return {
    startPublishedDate: `${start}T00:00:00.000Z`,
    endPublishedDate: `${end}T23:59:59.999Z`,
  };
}

/** Request source highlights, not generated summaries or full pages. */
export async function runExaSearch(
  input: ValidWebSearchInput,
  signal?: AbortSignal,
): Promise<ParsedWebSearchResponse> {
  const key = process.env.EXA_API_KEY?.trim();
  if (!key) throw new Error("Exa web search requires EXA_API_KEY.");
  const payload = await requestSearch(input, key, signal);
  if (!isRecord(payload) || !Array.isArray(payload.results)) {
    throw new Error("Exa returned malformed web search data: results is required.");
  }
  return { sources: payload.results.map(parseSource) };
}

async function requestSearch(
  input: ValidWebSearchInput,
  key: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(30_000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    requestSignal.throwIfAborted();
    response = await fetch("https://api.exa.ai/search", {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json", "x-api-key": key },
      signal: requestSignal,
      body: JSON.stringify({
        query: input.query,
        numResults: input.maxResults ?? WEB_SEARCH_MAX_RESULTS,
        includeDomains: input.domains,
        ...publicationWindow(input.freshness),
        contents: { highlights: true },
      }),
    });
    if (response.ok) return await response.json();
  } catch (error) {
    throw requestFailure(error, timeout, signal);
  }
  const hints: Record<number, string> = {
    401: "Check EXA_API_KEY.",
    402: "Check your Exa credits.",
    429: "Rate limit reached. Try again later.",
  };
  const hint = response.status >= 500 ? "Try again later." : hints[response.status];
  throw new Error(`Exa web search failed (HTTP ${response.status}).${hint ? ` ${hint}` : ""}`);
}

/** Don't expose response fragments from JSON errors or transport details to the model. */
function requestFailure(error: unknown, timeout: AbortSignal, signal?: AbortSignal): Error {
  if (signal?.aborted) return new Error("Web search was cancelled.");
  if (timeout.aborted) return new Error("Exa web search timed out after 30 seconds.");
  if (error instanceof SyntaxError) return new Error("Exa returned invalid JSON for web search.");
  return new Error("Exa web search request failed.");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseSource(value: unknown, index: number): WebSearchSource {
  if (!isRecord(value) || typeof value.url !== "string" || !value.url.trim()) {
    throw new Error(`Exa returned a missing or invalid URL at index ${index}.`);
  }
  const excerpts = value.highlights ?? [];
  if (!Array.isArray(excerpts) || !excerpts.every((item) => typeof item === "string")) {
    throw new Error(`Exa returned invalid highlights at index ${index}.`);
  }
  const url = value.url.trim();
  const title = typeof value.title === "string" ? value.title.trim() : "";
  const date =
    typeof value.publishedDate === "string" ? value.publishedDate.split("T")[0] : undefined;
  return {
    title: title || url,
    url,
    excerpts,
    ...(date && isValidIsoDate(date) ? { sourceDate: date } : {}),
  };
}
