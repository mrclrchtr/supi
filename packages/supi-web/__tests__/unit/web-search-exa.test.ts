import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeSupiConfig } from "@mrclrchtr/supi-core/config";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { createPiMock, makeCtx, markSupiProjectTrusted } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createChildWebToolsFactory } from "../../src/child.ts";
import { runWebSearch } from "../../src/tool/web_search/execute.ts";
import webExtension from "../../src/web.ts";

let cwd: string;
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "supi-exa-"));
  markSupiProjectTrusted(cwd);
  writeSupiConfig(
    { section: "web", scope: "project", cwd },
    { webSearchProvider: "exa", webSearchEnabled: true },
  );
  vi.stubEnv("EXA_API_KEY", "fixture-key");
  vi.stubEnv("PATH", cwd);
  vi.stubGlobal("fetch", request.mockReset());
});

afterEach(() => {
  resetDebugRegistry();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  rmSync(cwd, { recursive: true, force: true });
});

it("activates without bx and uses the parent's Exa provider for child searches", async () => {
  const pi = createPiMock();
  webExtension(pi);
  const ctx = makeCtx({ cwd });
  await pi.emit("session_start", { reason: "startup" }, ctx);
  expect(pi.getActiveTools()).toContain("web_search");
  expect(ctx.ui.notify).not.toHaveBeenCalled();

  const child = createPiMock();
  await createChildWebToolsFactory(["web_search"], cwd)(child);
  const tool = child.tools[0] as { execute: typeof runWebSearch };
  const source = {
    title: "News",
    url: "https://example.org",
    highlights: ["One", "Two"],
    publishedDate: "2026-03-04T13:00:00Z",
  };
  request.mockResolvedValue(Response.json({ results: [source, { url: "https://example.org/2" }] }));
  const result = await tool.execute(
    "id",
    {
      query: "news",
      domains: ["Example.org"],
      maxResults: 1,
      freshness: "2026-03-01to2026-03-04",
    },
    undefined,
    undefined,
    makeCtx({ cwd: join(cwd, "child") }) as never,
  );
  const [url, options] = request.mock.calls[0]!;
  expect(url).toBe("https://api.exa.ai/search");
  expect(options?.headers).toMatchObject({ "x-api-key": "fixture-key" });
  expect(JSON.parse(String(options?.body))).toMatchObject({
    query: "news",
    includeDomains: ["example.org"],
    numResults: 1,
    contents: { highlights: true },
    startPublishedDate: "2026-03-01T00:00:00.000Z",
    endPublishedDate: "2026-03-04T23:59:59.999Z",
  });
  expect(result.structuredContent.sources).toEqual([
    {
      title: "News",
      url: "https://example.org",
      excerpts: ["One", "Two"],
      sourceDate: "2026-03-04",
    },
  ]);
});

function search(signal?: AbortSignal) {
  return runWebSearch(
    "id",
    { query: "news", freshness: "pm" },
    signal,
    undefined,
    makeCtx({ cwd }) as never,
  );
}

it("uses a rolling 31-day window and accepts an empty result", async () => {
  vi.useFakeTimers({ now: new Date("2026-03-04T12:00:00Z") });
  request.mockResolvedValue(Response.json({ results: [] }));
  expect((await search()).structuredContent.sources).toEqual([]);
  expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toMatchObject({
    numResults: 20,
    startPublishedDate: "2026-02-01T12:00:00.000Z",
  });
});

it.each([
  ["/includeDomains/0", { domains: ["example.org"] }],
  ["/startPublishedDate", { freshness: "pw" }],
  ["/endPublishedDate", { freshness: "2026-03-01to2026-03-04" }],
] as const)("rejects an ignored filter at %s even with Debug disabled", async (path, filters) => {
  request.mockResolvedValue(
    Response.json({
      results: [{ url: "https://example.org" }],
      warnings: [{ code: "IGNORED_FIELD", path, message: "sensitive provider text" }],
    }),
  );
  await expect(
    runWebSearch(
      "id",
      { query: "news", ...filters },
      undefined,
      undefined,
      makeCtx({ cwd }) as never,
    ),
  ).rejects.toThrow("domains" in filters ? /ignored.*domains/ : /ignored.*freshness/);
});

it("keeps results for unrelated warnings and logs only machine identifiers", async () => {
  configureDebugRegistry({ enabled: true });
  request.mockResolvedValue(
    Response.json(
      {
        results: [],
        warnings: [
          { code: "IGNORED_FIELD", path: "/endPublishedDate", message: "private warning" },
          { code: "OTHER", path: "/startPublishedDate", message: "private warning" },
        ],
      },
      { headers: { "x-request-id": "req-42" } },
    ),
  );
  expect((await search()).structuredContent.sources).toEqual([]);
  const { events } = getDebugEvents({ source: "supi-web", level: "warning" });
  expect(events).toHaveLength(2);
  expect(events[1]?.data).toEqual({
    requestId: "req-42",
    code: "IGNORED_FIELD",
    field: "endPublishedDate",
  });
  expect(JSON.stringify(events)).not.toContain("private");
});

it("records Exa's search error tag and request ID without the human-readable error", async () => {
  configureDebugRegistry({ enabled: true });
  request.mockResolvedValue(
    Response.json(
      {
        requestId: "req-456",
        tag: "INVALID_API_KEY",
        error: "private error",
      },
      { status: 401 },
    ),
  );
  await expect(search()).rejects.toThrow(
    /^Exa web search failed \(HTTP 401\)\. Check EXA_API_KEY\.$/,
  );
  const { events } = getDebugEvents({ source: "supi-web", level: "error" });
  expect(events[0]?.data).toEqual({ status: 401, tag: "INVALID_API_KEY", requestId: "req-456" });
  expect(JSON.stringify(events)).not.toContain("private");
});

it("preserves HTTP status when reading diagnostics times out", async () => {
  configureDebugRegistry({ enabled: true });
  const timeout = new AbortController();
  const timer = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
  try {
    const response = new Response(null, { status: 429 });
    vi.spyOn(response, "json").mockImplementation(async () => {
      timeout.abort();
      throw timeout.signal.reason;
    });
    request.mockResolvedValue(response);
    await expect(search()).rejects.toThrow(/HTTP 429/);
    expect(getDebugEvents({ source: "supi-web" }).events[0]?.data).toMatchObject({ status: 429 });
  } finally {
    timer.mockRestore();
  }
});

it("accepts nested error identifiers but drops malformed tags", async () => {
  configureDebugRegistry({ enabled: true });
  request.mockResolvedValue(
    Response.json(
      {
        error: {
          code: "INVALID_KEY",
          type: "auth",
          requestId: "req-123",
          message: "private error",
        },
        tag: "private value",
      },
      { status: 401 },
    ),
  );
  await expect(search()).rejects.toThrow(
    /^Exa web search failed \(HTTP 401\)\. Check EXA_API_KEY\.$/,
  );
  const { events } = getDebugEvents({ source: "supi-web", level: "error" });
  expect(events[0]?.data).toEqual({
    status: 401,
    code: "INVALID_KEY",
    type: "auth",
    requestId: "req-123",
  });
  expect(JSON.stringify(events)).not.toContain("private");
});

it("fails on missing credentials, HTTP errors and malformed data without falling back", async () => {
  vi.stubEnv("EXA_API_KEY", " ");
  await expect(search()).rejects.toThrow("EXA_API_KEY");
  expect(request).not.toHaveBeenCalled();
  vi.stubEnv("EXA_API_KEY", "fixture-key");
  await expect(search(AbortSignal.abort())).rejects.toThrow("Web search was cancelled");
  request.mockResolvedValueOnce(new Response("sensitive provider text"));
  await expect(search()).rejects.toThrow(/^Exa returned invalid JSON for web search\.$/);
  request.mockResolvedValueOnce(new Response("private", { status: 429 }));
  await expect(search()).rejects.toThrow(/HTTP 429/);
  request.mockResolvedValueOnce(
    Response.json({ results: [{ url: "https://example.org", highlights: [42] }] }),
  );
  await expect(search()).rejects.toThrow(/highlights/);
});
