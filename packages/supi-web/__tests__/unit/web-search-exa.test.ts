import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeSupiConfig } from "@mrclrchtr/supi-core/config";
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

it("fails on missing credentials, HTTP errors and malformed data without falling back", async () => {
  vi.stubEnv("EXA_API_KEY", " ");
  await expect(search()).rejects.toThrow("EXA_API_KEY");
  expect(request).not.toHaveBeenCalled();
  vi.stubEnv("EXA_API_KEY", "fixture-key");
  await expect(search(AbortSignal.abort())).rejects.toThrow("Web search was cancelled");
  request.mockResolvedValueOnce(new Response("sensitive provider text"));
  await expect(search()).rejects.toThrow(/^Exa returned invalid JSON for web search\.$/);
  request.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(search()).rejects.toThrow(/401.*EXA_API_KEY/);
  request.mockResolvedValueOnce(new Response("private", { status: 429 }));
  await expect(search()).rejects.toThrow(/HTTP 429/);
  request.mockResolvedValueOnce(
    Response.json({ results: [{ url: "https://example.org", highlights: [42] }] }),
  );
  await expect(search()).rejects.toThrow(/highlights/);
});
