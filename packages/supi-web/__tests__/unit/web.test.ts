import { readFile } from "node:fs/promises";
import { createPiMock, makeCtx } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it, vi } from "vitest";
import type { WebFetchMdOutput } from "../../src/tool/web_fetch_md/result-schema.ts";
import { splitSectionsPage } from "../helpers/split-sections-page.ts";
import { expectStructuredContent } from "../helpers/structured-result.ts";

interface ThemeMock {
  fg: (_color: string, text: string) => string;
}

interface RenderableTool {
  execute: (...args: unknown[]) => Promise<unknown>;
  renderResult: (...args: unknown[]) => { render: (width: number) => string[] };
}

import webExtension from "../../src/web.ts";

function createTheme(): ThemeMock {
  return {
    fg: (_color, text) => text,
  };
}

function renderToolResult(tool: RenderableTool, result: unknown, expanded: boolean): string {
  return tool
    .renderResult(result, { expanded, isPartial: false }, createTheme(), {} as never)
    .render(120)
    .join("\n");
}

describe("webExtension", () => {
  it("registers web_fetch_md and an inactive web_search", () => {
    const pi = createPiMock();
    webExtension(pi);
    expect(pi.tools).toHaveLength(2);
    const tool = pi.tools[0] as { name: string; label: string };
    expect(tool.name).toBe("web_fetch_md");
    expect(tool.label).toBe("Web Fetch");
    expect(pi.tools[1]).toMatchObject({ name: "web_search", defaultActive: false });
  });

  it("rejects invalid URLs", async () => {
    const pi = createPiMock();
    webExtension(pi);
    const tool = pi.tools[0] as RenderableTool;

    await expect(
      tool.execute("tc-1", { url: "not-a-url" }, undefined, undefined, makeCtx()),
    ).rejects.toThrow("URL must be http(s)");
  });

  it("rejects non-http schemes", async () => {
    const pi = createPiMock();
    webExtension(pi);
    const tool = pi.tools[0] as RenderableTool;

    await expect(
      tool.execute("tc-1", { url: "ftp://example.com" }, undefined, undefined, makeCtx()),
    ).rejects.toThrow("URL must be http(s)");
  });

  it("fetches and returns markdown inline for small content", async () => {
    const pi = createPiMock();
    webExtension(pi);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "HEAD") {
          return new Response("", {
            status: 200,
            headers: { "content-type": "text/markdown" },
          });
        }
        return new Response("# Small\n\nContent", { status: 200 });
      }),
    );

    const tool = pi.tools[0] as RenderableTool;
    const result = (await tool.execute(
      "tc-1",
      { url: "https://example.com/doc" },
      undefined,
      undefined,
      makeCtx(),
    )) as {
      content: { text: string }[];
      details?: { chars: number; lines: number };
    };

    expect(result.content[0].text).toBe("# Small\n\nContent");
    expect(result.details?.chars).toBe(16);
    expect(result.details?.lines).toBe(3);
    expect(expectStructuredContent<WebFetchMdOutput>(tool, result)).toEqual({
      mode: "inline",
      url: "https://example.com/doc",
      chars: 16,
      lines: 3,
      markdown: result.content[0].text,
      modelOutput: { truncated: false },
    });

    const collapsed = renderToolResult(tool, result, false);
    const expanded = renderToolResult(tool, result, true);
    expect(collapsed).toContain("Fetched Markdown");
    expect(collapsed).toContain("expand for output");
    expect(collapsed).not.toContain("# Small");
    expect(expanded).toContain("# Small");
    expect(expanded).toContain("Content");

    vi.unstubAllGlobals();
  });

  it.each([true, false])("honors absLinks=%s for converted HTML", async (absLinks) => {
    const pi = createPiMock();
    webExtension(pi);
    const html = `
      <html><body><h1>Guide</h1>
      <p>Read the <a href="./reference">reference</a>.</p>
      <p><img src="../images/diagram.png" alt="diagram"></p>
      </body></html>
    `;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) =>
        String(url) === "https://example.com/docs/page"
          ? new Response(html, { headers: { "content-type": "text/html" } })
          : new Response("Not Found", { status: 404 }),
      ),
    );

    const tool = pi.tools[0] as RenderableTool;
    try {
      const result = await tool.execute(
        "links",
        { url: "https://example.com/docs/page", absLinks },
        undefined,
        undefined,
        makeCtx(),
      );
      const data = expectStructuredContent<WebFetchMdOutput>(tool, result);
      expect(data.mode).toBe("inline");
      if (data.mode !== "inline") throw new Error("Expected inline payload");
      expect(data.markdown).toContain(
        absLinks ? "[reference](https://example.com/docs/reference)" : "[reference](./reference)",
      );
      const absoluteImage = "![diagram](https://example.com/images/diagram.png)";
      expect(data.markdown).toContain(
        absLinks ? absoluteImage : "![diagram](../images/diagram.png)",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns native Markdown unchanged, including relative links and code examples", async () => {
    const pi = createPiMock();
    webExtension(pi);
    const markdown = [
      "# Guide",
      "",
      "[reference](./reference)",
      "![diagram](../images/diagram.png)",
      "",
      "```md",
      "[example](./keep-this-relative)",
      "```",
      "",
    ].join("\n");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (_url: unknown, init?: RequestInit) =>
          new Response(init?.method === "HEAD" ? null : markdown, {
            headers: { "content-type": "text/markdown" },
          }),
      ),
    );

    const tool = pi.tools[0] as RenderableTool;
    try {
      const result = await tool.execute(
        "native-markdown",
        { url: "https://example.com/docs/page" },
        undefined,
        undefined,
        makeCtx(),
      );
      expect(expectStructuredContent<WebFetchMdOutput>(tool, result)).toMatchObject({
        mode: "inline",
        markdown,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([["inline"], ["auto"]])(
    "saves an image and returns its path in %s mode",
    async (outputMode) => {
      const pi = createPiMock();
      webExtension(pi);
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0xff, 0xfe]);
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async (_url: unknown, init?: RequestInit) =>
            new Response(init?.method === "HEAD" ? null : png.slice(), {
              headers: { "content-type": "image/png" },
            }),
        ),
      );
      const tool = pi.tools[0] as RenderableTool;
      try {
        const result = await tool.execute(
          "image",
          { url: "https://example.com/logo.png", outputMode },
          undefined,
          undefined,
          makeCtx(),
        );
        const data = expectStructuredContent<WebFetchMdOutput>(tool, result);
        if (data.mode !== "file") throw new Error("Expected file payload");
        expect(data).toMatchObject({ mediaType: "image/png", bytes: png.byteLength });
        expect(data.filePath.endsWith(".png")).toBe(true);
        expect(new Uint8Array(await readFile(data.filePath))).toEqual(png);
        expect(result).toMatchObject({
          content: [{ text: expect.stringContaining(data.filePath) }],
        });
        expect(renderToolResult(tool, result, false)).toContain("Saved image to");
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it.each([
    ["file", "# Small"],
    ["auto", "x".repeat(15_001)],
  ])("keeps %s file delivery usable without duplicating the body", async (outputMode, markdown) => {
    const pi = createPiMock();
    webExtension(pi);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (_url: unknown, init?: RequestInit) =>
          new Response(init?.method === "HEAD" ? null : markdown, {
            headers: { "content-type": "text/markdown" },
          }),
      ),
    );
    const tool = pi.tools[0] as RenderableTool;
    try {
      const result = await tool.execute(
        "file",
        {
          url: "https://example.com/file",
          outputMode,
        },
        undefined,
        undefined,
        makeCtx(),
      );
      const data = expectStructuredContent<WebFetchMdOutput>(tool, result);
      expect(data.mode).toBe("file");
      if (data.mode !== "file") throw new Error("Expected file payload");
      expect(data.chars).toBe(markdown.length);
      expect(await readFile(data.filePath, "utf8")).toBe(markdown);
      expect(result).toMatchObject({
        content: [{ text: expect.stringContaining(data.filePath) }],
        details: { filePath: data.filePath },
      });
      expect(renderToolResult(tool, result, false)).toContain("Saved Markdown to");
      expect(data).not.toHaveProperty("markdown");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    {
      name: "an empty successful body",
      response: () => new Response("", { status: 202, headers: { "content-type": "text/html" } }),
      expected: "empty body (HTTP 202)",
    },
    {
      name: "an HTML shell without content",
      response: () =>
        new Response(
          `<html><head><title>App</title></head><body><h1>Docs</h1><div id="root"></div>${"<script>render()</script>".repeat(20)}</body></html>`,
          { headers: { "content-type": "text/html" } },
        ),
      expected: "may render its content with JavaScript",
    },
    {
      name: "a page whose extraction kept one of its sections",
      response: () =>
        new Response(splitSectionsPage({ main: false }), {
          headers: { "content-type": "text/html" },
        }),
      expected: "parts of the page are probably missing",
    },
  ])("flags $name instead of returning it as an ordinary page", async ({ response, expected }) => {
    const pi = createPiMock();
    webExtension(pi);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response()),
    );
    const tool = pi.tools[0] as RenderableTool;

    try {
      const result = (await tool.execute(
        "tc-1",
        { url: "https://example.com/app" },
        undefined,
        undefined,
        makeCtx(),
      )) as { content: { text: string }[] };

      expect(result.content[0].text).toContain(expected);
      expect(result.content[0].text).toContain('fetchMode: "firecrawl"');
      const data = expectStructuredContent<WebFetchMdOutput>(tool, result);
      expect(data.notice).toContain(expected);
      // The notice is reported beside the content, not written into it.
      if (data.mode !== "inline") throw new Error("Expected inline payload");
      expect(data.markdown).not.toContain("Notice");
      expect(renderToolResult(tool, result, false)).toContain("[content notice]");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not flag short content that is what the server sent", async () => {
    const pi = createPiMock();
    webExtension(pi);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response('{"ok":true}', { headers: { "content-type": "application/json" } }),
      ),
    );
    const tool = pi.tools[0] as RenderableTool;

    try {
      const result = (await tool.execute(
        "tc-1",
        { url: "https://example.com/api/status" },
        undefined,
        undefined,
        makeCtx(),
      )) as { content: { text: string }[] };

      expect(result.content[0].text).toBe('```json\n{"ok":true}\n```\n');
      expect(expectStructuredContent<WebFetchMdOutput>(tool, result).notice).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("truncates model-visible inline output and saves full content", async () => {
    const pi = createPiMock();
    webExtension(pi);
    const largeMarkdown = Array.from({ length: 2001 }, (_, index) => `line ${index}`).join("\n");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "HEAD") {
          return new Response("", {
            status: 200,
            headers: { "content-type": "text/markdown" },
          });
        }
        return new Response(largeMarkdown, { status: 200 });
      }),
    );

    const tool = pi.tools[0] as RenderableTool;
    const result = (await tool.execute(
      "tc-1",
      { url: "https://example.com/huge", outputMode: "inline" },
      undefined,
      undefined,
      makeCtx(),
    )) as {
      content: { text: string }[];
      details?: { fullOutputPath?: string; truncation?: { truncated: boolean } };
    };

    expect(result.content[0].text).toMatch(
      /\[Showing lines 1-\d+ of \d+\. Full output: .*offset=\d+ to continue\.\]$/,
    );
    expect(result.details?.truncation?.truncated).toBe(true);
    expect(result.details?.fullOutputPath).toMatch(/web-fetch-md-/);
    const data = expectStructuredContent<WebFetchMdOutput>(tool, result);
    expect(data.mode).toBe("inline");
    if (data.mode !== "inline") throw new Error("Expected inline payload");
    expect(data.markdown).toBe(largeMarkdown);
    expect(data.modelOutput).toEqual({
      truncated: true,
      fullOutputPath: result.details?.fullOutputPath,
    });
    expect(renderToolResult(tool, result, false)).toContain("[truncated]");

    vi.unstubAllGlobals();
  });
});
