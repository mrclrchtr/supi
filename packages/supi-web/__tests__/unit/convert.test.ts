import { describe, expect, it } from "vitest";
import { convertHtml, htmlToMarkdown, wrapAsCodeBlock } from "../../src/convert.ts";
import { splitSectionsPage } from "../helpers/split-sections-page.ts";

describe("wrapAsCodeBlock", () => {
  it("puts each member of minified JSON on its own line without changing any value", () => {
    const value = {
      name: "pi-sandbox",
      // Exceeds Number.MAX_SAFE_INTEGER after the edit below; a parse round trip would alter it.
      id: 1,
      text: 'braces { } [ ] , : and "quotes" \\ stay inside strings',
      versions: Array.from({ length: 60 }, (_, index) => ({ version: `1.0.${index}`, tags: [] })),
      empty: {},
    };
    const minified = JSON.stringify(value).replace('"id":1', '"id":12345678901234567890');
    expect(minified.length).toBeGreaterThan(500);

    const fenced = wrapAsCodeBlock(
      minified,
      "https://registry.example.com/pkg",
      "application/json",
    );
    const body = fenced.replace(/^```json\n/, "").replace(/```\n$/, "");

    expect(Math.max(...body.split("\n").map((line) => line.length))).toBeLessThan(100);
    expect(body).toContain('"id": 12345678901234567890');
    expect(body).toContain('"empty": {}');
    expect(body).toContain('"tags": []');
    expect(JSON.parse(body)).toEqual(JSON.parse(minified));
  });

  it("keeps long-line text that is not valid JSON unchanged", () => {
    const broken = `{"a": "${"x".repeat(600)}"`;

    expect(wrapAsCodeBlock(broken, "https://example.com/data.json")).toBe(
      `\`\`\`json\n${broken}\n\`\`\`\n`,
    );
  });

  it("wraps plain text in fenced code", () => {
    const result = wrapAsCodeBlock("hello world", "https://example.com/file.txt");
    expect(result).toContain("```\nhello world\n```");
  });

  it("uses language from URL extension", () => {
    const result = wrapAsCodeBlock("const x = 1;", "https://example.com/script.ts");
    expect(result).toContain("```ts\n");
  });

  it.each([
    ["application/json; charset=utf-8", "https://api.example.com/repos/pdf.js", "json"],
    ["application/rss+xml", "https://example.com/feed/", "xml"],
    ["text/plain", "https://example.com/script.ts", "ts"],
  ])("prefers the language named by %s over the URL extension", (contentType, url, language) => {
    expect(wrapAsCodeBlock("body", url, contentType)).toContain(`\`\`\`${language}\n`);
  });

  it("handles backticks in content by using longer fence", () => {
    const result = wrapAsCodeBlock("code with `backticks`", "https://example.com/file.txt");
    expect(result).toContain("```\n");
    expect(result).toContain("```\n");
  });
});

describe("htmlToMarkdown", () => {
  it("converts simple HTML to markdown", async () => {
    const html = `
			<html><head><title>Test Page</title></head>
			<body><h1>Hello</h1><p>World</p></body></html>
		`;
    const result = await htmlToMarkdown(html, "https://example.com/page", { absLinks: false });
    expect(result).toContain("# Hello");
    expect(result).toContain("World");
  });

  it("preserves relative links and images when absolute links are disabled", async () => {
    const html = `
      <html><head><base href="https://cdn.example.com/docs/"></head><body>
      <h1>Guide</h1>
      <p>Read the <a href="./reference?mode=read#intro">reference</a>.</p>
      <p><img src="../images/diagram.png" alt="diagram"></p>
      </body></html>
    `;

    const result = await htmlToMarkdown(html, "https://example.com/page", { absLinks: false });

    expect(result).toContain("[reference](./reference?mode=read#intro)");
    expect(result).toContain("![diagram](../images/diagram.png)");
  });

  it("absolutizes relative links and images", async () => {
    const html = `
			<html><body>
			<a href="/path">relative</a>
			<a href="https://other.com/page">absolute</a>
      <img src="./diagram.png" alt="diagram">
			</body></html>
		`;
    const result = await htmlToMarkdown(html, "https://example.com/page", { absLinks: true });
    expect(result).toContain("https://example.com/path");
    expect(result).toContain("https://other.com/page");
    expect(result).toContain("![diagram](https://example.com/diagram.png)");
  });

  it("does not trust original-URL markers supplied by the page", async () => {
    const html = `
      <html><body><p>
      <a href="./reference" data-supi-original-url="https://other.example/forged">reference</a>
      <a data-supi-original-url="https://other.example/injected">plain text</a>
      </p></body></html>
    `;

    const result = await htmlToMarkdown(html, "https://example.com/page", { absLinks: false });

    expect(result).toContain("[reference](./reference)");
    expect(result).toContain("plain text");
    expect(result).not.toContain("other.example");
  });

  it.each([true, false])("filters unsafe URL schemes with absLinks=%s", async (absLinks) => {
    const html = `
      <html><body><h1>Guide</h1>
      <p>Safe content with an <a href="data:text/plain,unsafe">unsafe link</a>.</p>
      <img src="file:///private/diagram.png" alt="unsafe image">
      </body></html>
    `;

    const result = await htmlToMarkdown(html, "https://example.com/page", { absLinks });

    expect(result).toContain("Safe content");
    expect(result).toContain("unsafe link");
    expect(result).not.toContain("data:");
    expect(result).not.toContain("file:");
  });

  it("wraps plain text as code block", async () => {
    const text = "just some plain text content";
    const result = await htmlToMarkdown(text, "https://example.com/file.txt", { absLinks: false });
    expect(result).toContain("```");
    expect(result).toContain("just some plain text content");
  });

  it("removes script and style tags", async () => {
    const html = `
			<html><body>
			<h1>Title</h1>
			<script>alert('x')</script>
			<style>.x{color:red}</style>
			<p>Content</p>
			</body></html>
		`;
    const result = await htmlToMarkdown(html, "https://example.com/page", { absLinks: false });
    expect(result).toContain("Title");
    expect(result).toContain("Content");
    expect(result).not.toContain("alert");
    expect(result).not.toContain("color:red");
  });
});

describe("convertHtml", () => {
  it("converts the main element when Readability keeps only one section of it", async () => {
    const result = await convertHtml(splitSectionsPage({ main: true }), "https://example.com/a");

    expect(result.markdown).toContain("Section one");
    expect(result.markdown).toContain("Section two");
    expect(result.markdown).not.toContain("Home");
    expect(result.extractionLoss).toMatchObject({ source: "main" });
  });

  it("keeps the article and reports the loss when the page has no main element", async () => {
    const result = await convertHtml(splitSectionsPage({ main: false }), "https://example.com/a");

    expect(result.markdown).not.toContain("Section two");
    expect(result.extractionLoss).toMatchObject({ source: "article" });
    const { articleChars, pageChars } = result.extractionLoss ?? { articleChars: 0, pageChars: 0 };
    expect(articleChars).toBeLessThan(pageChars / 2);
  });

  it("reports no loss when navigation is all that Readability drops", async () => {
    const result = await convertHtml(
      `<html><body><nav>${'<a href="/x">Menu entry</a> '.repeat(400)}</nav><div><article><h1>Title</h1><p>${"A complete article sentence, with commas, and detail. ".repeat(20)}</p></article></div></body></html>`,
      "https://example.com/a",
    );

    expect(result.extractionLoss).toBeUndefined();
  });
});
