import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WebSearchSource } from "../../src/tool/web_search/parse.ts";
import {
  limitSearchOutput,
  WEB_SEARCH_INLINE_MAX_BYTES,
} from "../../src/tool/web_search/result.ts";

async function formatSearchResults(sources: WebSearchSource[]): Promise<string> {
  return (await limitSearchOutput(sources)).text;
}

const introduction =
  "Source excerpts. Dates are provider-reported publication or modification dates.";

describe("web_search result format", () => {
  it("uses one introduction and keeps dates beside their sources", async () => {
    const output = await formatSearchResults([
      {
        title: "First source",
        url: "https://example.test/first",
        sourceDate: "2026-09-16",
        excerpts: ["First passage", "Second passage"],
      },
      {
        title: "Second source",
        url: "https://example.test/second",
        sourceDate: "2026-09-17",
        excerpts: ["Third passage"],
      },
    ]);

    expect(output).toBe(
      [
        introduction,
        "",
        "### [First source](<https://example.test/first>)",
        "Source date: 2026-09-16",
        "",
        "> First passage",
        "",
        "> Second passage",
        "",
        "### [Second source](<https://example.test/second>)",
        "Source date: 2026-09-17",
        "",
        "> Third passage",
      ].join("\n"),
    );
    expect(output.match(/provider-reported/g)).toHaveLength(1);
    expect(output).not.toContain("Source Excerpt");
  });

  it("preserves multiline content and separates excerpts with blank lines", async () => {
    const excerpts = [
      "```ts\nconst greeting = 'こんにちは';\n```",
      "| Name | Count |\n| --- | --- |\n| Example | 17 |",
      '{"count":17,"enabled":false,"value":null}',
    ];
    const output = await formatSearchResults([
      { title: "Structured content", url: "https://example.test/data", excerpts },
    ]);

    expect(output).toContain(
      [
        "> ```ts",
        "> const greeting = 'こんにちは';",
        "> ```",
        "",
        "> | Name | Count |",
        "> | --- | --- |",
        "> | Example | 17 |",
        "",
        '> {"count":17,"enabled":false,"value":null}',
      ].join("\n"),
    );
    expect(output).not.toContain("Source date:");
    expect(output).not.toContain("  >");
  });

  it("does not remove repeated or empty excerpts", async () => {
    const output = await formatSearchResults([
      {
        title: "Repeated passages",
        url: "https://example.test/repeated",
        excerpts: ["Same passage", "", "Same passage"],
      },
    ]);

    expect(output).toContain("> Same passage\n\n> \n\n> Same passage");
  });

  it("keeps the empty-search result unchanged", async () => {
    expect(await formatSearchResults([])).toBe("No web search sources found.");
  });
});

describe("web_search inline budget", () => {
  it("counts sources hidden by the line limit as omitted", async () => {
    const manyLines = Array.from({ length: 2100 }, () => "a").join("\n");
    const output = await limitSearchOutput([
      { title: "Many lines", url: "https://example.test/lines", excerpts: [manyLines] },
      { title: "Second", url: "https://example.test/second", excerpts: ["second"] },
      { title: "Third", url: "https://example.test/third", excerpts: ["third"] },
    ]);

    expect(output.shownSourceCount).toBe(1);
    expect(output.sourceCut).toBe(true);
    expect(output.text).toContain("[Showing 1 of 3 sources, 2 omitted, source 1 cut");
    expect(output.text).not.toContain("Second");
    expect(readFileSync(output.fullOutputPath as string, "utf8")).toContain("> third");
  });

  it("shows the beginning of a single excerpt line larger than the budget", async () => {
    const output = await limitSearchOutput([
      {
        title: "One long line",
        url: "https://example.test/long",
        excerpts: [`start ${"€".repeat(10_000)}`],
      },
    ]);

    expect(output.text).toContain("> start €€€");
    expect(output.text).not.toContain("\uFFFD");
    expect(output.text).toContain("[Showing 1 of 1 source, source 1 cut");
    expect(Buffer.byteLength(output.text, "utf8")).toBeLessThanOrEqual(WEB_SEARCH_INLINE_MAX_BYTES);
    // A cut inside a line continues at that line of the full output.
    const shown = output.text.slice(0, output.text.lastIndexOf("\n\n["));
    const shownLines = shown.split("\n").length;
    expect(output.text).toMatch(new RegExp(`offset=${shownLines} to continue\\.\\]$`));
    const fullLine = readFileSync(output.fullOutputPath as string, "utf8").split("\n")[
      shownLines - 1
    ];
    expect(fullLine?.startsWith(shown.split("\n").at(-1) as string)).toBe(true);
    expect(fullLine).not.toBe(shown.split("\n").at(-1));
  });
});
