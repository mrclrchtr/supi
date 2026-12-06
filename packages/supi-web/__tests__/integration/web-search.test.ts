import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createPiMock, getTool, getTools, makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import extension from "../../src/extension.ts";
import { WEB_SEARCH_INLINE_MAX_BYTES } from "../../src/tool/web_search/result.ts";
import type { WebSearchOutput } from "../../src/tool/web_search/result-schema.ts";
import webExtension from "../../src/web.ts";
import {
  createFakeBx,
  type FakeBx,
  readFakeBxArgs,
  restoreFakeBx,
  useFakeBx,
  writeWebSearchSetting,
} from "../helpers/fake-bx.ts";
import { expectStructuredContent } from "../helpers/structured-result.ts";

type WebSearchTool = {
  execute: (...args: unknown[]) => Promise<unknown>;
};

describe("web_search process integration", () => {
  let fake: FakeBx;
  let originalEnvironment: Record<string, string | undefined>;

  beforeEach(() => {
    originalEnvironment = Object.fromEntries(
      ["PATH", "BX_ARGS_FILE", "BX_OUTPUT", "BX_STDERR", "BX_EXIT_CODE"].map((key) => [
        key,
        process.env[key],
      ]),
    );
    fake = createFakeBx();
    vi.stubEnv("BRAVE_SEARCH_API_KEY", "");
    vi.stubEnv("BX_KEY_EXIT_CODE", "0");
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    vi.unstubAllEnvs();
    fake.cleanup();
  });

  it("passes exact direct arguments, including a leading-hyphen query", async () => {
    useFakeBx(fake, JSON.stringify({ grounding: { generic: [] } }));
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    await pi.emit("session_start", { reason: "startup" }, makeCtx({ cwd: fake.cwd }));
    expect(pi.getActiveTools()).toContain("web_search");

    const tool = getTool(pi, "web_search") as unknown as WebSearchTool;
    await tool.execute(
      "call-1",
      { query: "-leading query", freshness: "pw" },
      undefined,
      undefined,
      makeCtx({ cwd: fake.cwd }),
    );

    expect(readFakeBxArgs(fake)).toEqual([
      "context",
      "--max-tokens",
      "4096",
      "--extra",
      "freshness=pw",
      "--",
      "-leading query",
    ]);
  });

  it("requests only the fixed token budget when freshness is omitted", async () => {
    useFakeBx(fake, JSON.stringify({ grounding: { generic: [] } }));
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    await pi.emit("session_start", { reason: "startup" }, makeCtx({ cwd: fake.cwd }));
    const tool = getTool(pi, "web_search") as unknown as WebSearchTool;

    await tool.execute(
      "call-2",
      { query: "ordinary query" },
      undefined,
      undefined,
      makeCtx({ cwd: fake.cwd }),
    );

    expect(readFakeBxArgs(fake)).toEqual([
      "context",
      "--max-tokens",
      "4096",
      "--",
      "ordinary query",
    ]);
  });

  it("warns on load when enabled but bx is missing", async () => {
    useFakeBx(fake, JSON.stringify({ grounding: { generic: [] } }));
    rmSync(join(fake.directory, "bx"));
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    const ctx = makeCtx({ cwd: fake.cwd });
    await pi.emit("session_start", { reason: "startup" }, ctx);

    expect(pi.getActiveTools()).not.toContain("web_search");
    expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("bx"), "warning");
  });

  it("warns on load without an API key but keeps web_search registered", async () => {
    useFakeBx(fake, JSON.stringify({ grounding: { generic: [] } }));
    vi.stubEnv("BX_KEY_EXIT_CODE", "2");
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    const ctx = makeCtx({ cwd: fake.cwd });
    await pi.emit("session_start", { reason: "startup" }, ctx);

    expect(pi.getActiveTools()).toContain("web_search");
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("no Brave API key"),
      "warning",
    );
  });

  it("does not warn on load when an API key is configured", async () => {
    useFakeBx(fake, JSON.stringify({ grounding: { generic: [] } }));
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    const ctx = makeCtx({ cwd: fake.cwd });
    await pi.emit("session_start", { reason: "startup" }, ctx);

    expect(pi.getActiveTools()).toContain("web_search");
    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("keeps web_fetch_md available when Web Search is disabled", async () => {
    useFakeBx(fake, JSON.stringify({ grounding: { generic: [] } }));
    writeWebSearchSetting(fake.cwd, false);

    const pi = createPiMock();
    webExtension(pi);
    await pi.emit("session_start", { reason: "startup" }, makeCtx({ cwd: fake.cwd }));

    expect(pi.getActiveTools()).not.toContain("web_search");
    expect(getTool(pi, "web_fetch_md")).toBeDefined();
  });

  it("returns all sources, excerpts, added fields, and safe source dates", async () => {
    const firstUrl = "https://example.test/first";
    const secondUrl = "https://example.test/second";
    const encodedSnippet = JSON.stringify({ text: "structured excerpt" });
    useFakeBx(
      fake,
      JSON.stringify({
        grounding: {
          generic: [
            {
              title: "First source",
              url: firstUrl,
              snippets: ["first excerpt", encodedSnippet],
              extra: { ignored: true },
            },
            {
              title: "Second source",
              url: secondUrl,
              snippets: ["second excerpt"],
            },
          ],
        },
        sources: {
          [firstUrl]: { age: ["2024-02-29", "provider detail"], extra: true },
          [secondUrl]: { age: ["not a date"] },
        },
        extraEnvelopeField: "ignored",
      }),
    );
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    await pi.emit("session_start", { reason: "startup" }, makeCtx({ cwd: fake.cwd }));
    const tool = getTool(pi, "web_search") as unknown as WebSearchTool;
    const result = (await tool.execute(
      "call-3",
      { query: "sources" },
      undefined,
      undefined,
      makeCtx({ cwd: fake.cwd }),
    )) as {
      content: Array<{ text: string }>;
      details: { sourceCount: number; excerptCount: number };
    };

    expect(result.content[0]?.text).toContain("First source");
    expect(result.content[0]?.text).toContain(firstUrl);
    expect(result.content[0]?.text).toContain(encodedSnippet);
    expect(result.content[0]?.text).toContain("second excerpt");
    expect(result.content[0]?.text).toContain("Source date: 2024-02-29");
    expect(result.content[0]?.text).toContain(
      "Dates are provider-reported publication or modification dates.",
    );
    expect(result.content[0]?.text).not.toContain("Source Excerpt:");
    expect(result.content[0]?.text).not.toContain("not a date");
    expect(result.details).toEqual(expect.objectContaining({ sourceCount: 2, excerptCount: 3 }));
    const data = expectStructuredContent<WebSearchOutput>(tool, result);
    expect(data).toEqual({
      sources: [
        {
          title: "First source",
          url: firstUrl,
          excerpts: ["first excerpt", encodedSnippet],
          sourceDate: "2024-02-29",
        },
        { title: "Second source", url: secondUrl, excerpts: ["second excerpt"] },
      ],
      sourceCount: result.details.sourceCount,
      excerptCount: result.details.excerptCount,
      modelOutput: { truncated: false },
    });
  });

  it("decodes UTF-8 when a multibyte character crosses stdout chunks", async () => {
    fake.cleanup();
    fake = createFakeBx({ splitUtf8: true });
    useFakeBx(fake, "");
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    await pi.emit("session_start", { reason: "startup" }, makeCtx({ cwd: fake.cwd }));
    const tool = getTool(pi, "web_search") as unknown as WebSearchTool;
    const result = (await tool.execute(
      "call-utf8",
      { query: "utf8" },
      undefined,
      undefined,
      makeCtx({ cwd: fake.cwd }),
    )) as { content: Array<{ text: string }> };

    expect(result.content[0]?.text).toContain("€");
    expect(result.content[0]?.text).not.toContain("�");
  });

  it("accepts a valid empty generic list", async () => {
    useFakeBx(fake, JSON.stringify({ grounding: { generic: [] }, unknown: true }));
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    await pi.emit("session_start", { reason: "startup" }, makeCtx({ cwd: fake.cwd }));
    const tool = getTool(pi, "web_search") as unknown as WebSearchTool;

    const result = (await tool.execute(
      "call-4",
      { query: "no sources" },
      undefined,
      undefined,
      makeCtx({ cwd: fake.cwd }),
    )) as { content: Array<{ text: string }>; details: { sourceCount: number } };

    expect(result.content[0]?.text).toBe("No web search sources found.");
    expect(result.details.sourceCount).toBe(0);
    expect(expectStructuredContent<WebSearchOutput>(tool, result)).toEqual({
      sources: [],
      sourceCount: 0,
      excerptCount: 0,
      modelOutput: { truncated: false },
    });
  });

  it("syncs web_search with the persisted setting at each session start", async () => {
    useFakeBx(fake, JSON.stringify({ grounding: { generic: [] } }));
    writeWebSearchSetting(fake.cwd, false);

    const pi = createPiMock();
    webExtension(pi);
    await pi.emit("session_start", { reason: "startup" }, makeCtx({ cwd: fake.cwd }));
    expect(pi.getActiveTools()).not.toContain("web_search");

    writeWebSearchSetting(fake.cwd, true);
    await pi.emit("session_start", { reason: "reload" }, makeCtx({ cwd: fake.cwd }));
    expect(pi.getActiveTools()).toContain("web_search");

    writeWebSearchSetting(fake.cwd, false);
    await pi.emit("session_start", { reason: "reload" }, makeCtx({ cwd: fake.cwd }));
    expect(pi.getActiveTools()).not.toContain("web_search");
  });

  it("activates web_search at the next session start once bx is installed", async () => {
    useFakeBx(fake, JSON.stringify({ grounding: { generic: [] } }));
    rmSync(join(fake.directory, "bx"));
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    await pi.emit("session_start", { reason: "startup" }, makeCtx({ cwd: fake.cwd }));
    expect(pi.getActiveTools()).not.toContain("web_search");

    restoreFakeBx(fake);
    await pi.emit("session_start", { reason: "reload" }, makeCtx({ cwd: fake.cwd }));
    expect(pi.getActiveTools()).toContain("web_search");
  });

  it("loads the existing web tools when bx is missing", async () => {
    useFakeBx(fake, JSON.stringify({ grounding: { generic: [] } }));
    rmSync(join(fake.directory, "bx"));
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    extension(pi);
    await pi.emit("session_start", { reason: "reload" }, makeCtx({ cwd: fake.cwd }));

    expect(getTools(pi).map((tool) => tool.name)).toEqual([
      "web_fetch_md",
      "web_search",
      "web_docs_search",
      "web_docs_fetch",
    ]);
    expect(pi.getActiveTools()).not.toContain("web_search");
  });

  it("passes maxResults and domains to bx and returns at most maxResults sources", async () => {
    const generic = Array.from({ length: 8 }, (_, index) => ({
      title: `Source ${index}`,
      url: `https://example.test/${index}`,
      snippets: [`excerpt ${index}`],
    }));
    useFakeBx(fake, JSON.stringify({ grounding: { generic } }));
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    await pi.emit("session_start", { reason: "startup" }, makeCtx({ cwd: fake.cwd }));
    const tool = getTool(pi, "web_search") as unknown as WebSearchTool;
    const result = (await tool.execute(
      "call-max",
      { query: "limited", maxResults: 5, domains: ["Example.test"] },
      undefined,
      undefined,
      makeCtx({ cwd: fake.cwd }),
    )) as { content: Array<{ text: string }>; details: { sourceCount: number } };

    expect(readFakeBxArgs(fake)).toEqual([
      "context",
      "--max-tokens",
      "4096",
      "--max-urls",
      "5",
      "--include-site",
      "example.test",
      "--",
      "limited",
    ]);
    expect(result.details.sourceCount).toBe(5);
    expect(result.content[0]?.text).toContain("Source 4");
    expect(result.content[0]?.text).not.toContain("Source 5");
    expect(expectStructuredContent<WebSearchOutput>(tool, result).sources).toHaveLength(5);
  });

  it("keeps whole sources under the inline budget and saves the full result", async () => {
    const generic = Array.from({ length: 10 }, (_, index) => ({
      title: `Source ${index}`,
      url: `https://example.test/${index}`,
      snippets: [`${"x".repeat(3000)} end ${index}`],
    }));
    useFakeBx(fake, JSON.stringify({ grounding: { generic } }));
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    await pi.emit("session_start", { reason: "startup" }, makeCtx({ cwd: fake.cwd }));
    const tool = getTool(pi, "web_search") as unknown as WebSearchTool;
    const result = (await tool.execute(
      "call-budget",
      { query: "large sources" },
      undefined,
      undefined,
      makeCtx({ cwd: fake.cwd }),
    )) as {
      content: Array<{ text: string }>;
      details: { sourceCount: number; omittedSourceCount: number; fullOutputPath?: string };
    };

    const text = result.content[0]?.text ?? "";
    const fullOutputPath = result.details.fullOutputPath as string;
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(WEB_SEARCH_INLINE_MAX_BYTES);
    expect(text).toContain("end 2");
    expect(text).not.toContain("Source 3");
    const notice = `[Showing 3 of 10 sources, 7 omitted to stay under 12 KB. Full output: ${fullOutputPath}. Use read with offset=`;
    expect(text).toContain(notice);
    // The read offset is the first line of the full output that the shown text does not contain.
    const shown = text.slice(0, text.lastIndexOf("\n\n["));
    const offset = Number(text.match(/offset=(\d+) to continue\.\]$/)?.[1]);
    const fullLines = readFileSync(fullOutputPath, "utf8").split("\n");
    expect(fullLines.slice(0, offset - 1).join("\n")).toBe(shown);
    expect(result.details).toEqual(
      expect.objectContaining({ sourceCount: 10, omittedSourceCount: 7 }),
    );
    expect(readFileSync(fullOutputPath, "utf8")).toContain("end 9");
    const data = expectStructuredContent<WebSearchOutput>(tool, result);
    expect(data.sources).toHaveLength(10);
    expect(data.modelOutput).toEqual({ truncated: true, fullOutputPath });
  });

  it("does not slice a large provider source list", async () => {
    const generic = Array.from({ length: 12 }, (_, index) => ({
      title: `Source ${index}`,
      url: `https://example.test/${index}`,
      snippets: [`excerpt ${index}a`, `excerpt ${index}b`],
    }));
    useFakeBx(fake, JSON.stringify({ grounding: { generic } }));
    writeWebSearchSetting(fake.cwd, true);

    const pi = createPiMock();
    webExtension(pi);
    await pi.emit("session_start", { reason: "startup" }, makeCtx({ cwd: fake.cwd }));
    const tool = getTool(pi, "web_search") as unknown as WebSearchTool;
    const result = (await tool.execute(
      "call-5",
      { query: "many sources" },
      undefined,
      undefined,
      makeCtx({ cwd: fake.cwd }),
    )) as { content: Array<{ text: string }>; details: { sourceCount: number } };

    expect(result.content[0]?.text).toContain("Source 11");
    expect(result.content[0]?.text).toContain("excerpt 11b");
    expect(result.details.sourceCount).toBe(12);
  });
});
