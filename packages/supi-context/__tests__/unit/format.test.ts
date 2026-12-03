import type { Theme } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import type { ContextAnalysis } from "../../src/analysis.ts";
import { formatContextReport } from "../../src/format.ts";
import { ContextReportComponent } from "../../src/report-component.ts";
import { makeAnalysis } from "../helpers/analysis-fixture.ts";

const mockTheme = {
  fg: (color: string, text: string) => `[${color}]${text}[/${color}]`,
} as unknown as Theme;

// Pass-through theme for tests that only check content presence (not color tags).
// Prevents mock tag inflation from interfering with truncateToWidth.
const plainTheme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as unknown as Theme;

function has(lines: string[], text: string): boolean {
  return lines.some((line) => line.includes(text));
}

describe("formatContextReport", () => {
  it("renders model, usage bar, and capacity outside the attribution categories", () => {
    const lines = formatContextReport(makeAnalysis(), mockTheme);

    expect(has(lines, "Test Model")).toBe(true);
    expect(has(lines, "[warning]▒[/warning] Compaction reserve")).toBe(true);
    expect(has(lines, "[dim]░[/dim] Headroom")).toBe(true);
    expect(has(lines, "Usage by category")).toBe(true);
    expect(has(lines, "Tool declarations")).toBe(true);
    expect(has(lines, "Free space")).toBe(false);
  });

  it("shows the unattributed remainder and marks estimates above the measured total", () => {
    const positive = formatContextReport(makeAnalysis(), plainTheme);
    const negative = formatContextReport(
      makeAnalysis({
        categories: { ...makeAnalysis().categories, unattributed: -1_500 },
      }),
      plainTheme,
    );

    expect(has(positive, "Unattributed")).toBe(true);
    expect(has(positive, "provider overhead")).toBe(true);
    expect(has(negative, "-1.5k")).toBe(true);
    expect(has(negative, "Estimates exceed the measured total")).toBe(true);
  });

  it("states whether estimates are calibrated", () => {
    expect(has(formatContextReport(makeAnalysis(), plainTheme), "×1.6 calibrated")).toBe(true);
    expect(
      has(formatContextReport(makeAnalysis({ calibrationFactor: null }), plainTheme), "chars/4"),
    ).toBe(true);
  });

  it("lists prompt sections and their parts with owners or sources", () => {
    const lines = formatContextReport(makeAnalysis(), plainTheme, 120);

    expect(
      lines.some((l) => l.includes("jev_classification") && l.includes("supi-pi-patches")),
    ).toBe(true);
    expect(lines.some((l) => l.includes("review_run") && l.includes("supi-review"))).toBe(true);
    expect(has(lines, "npm:@mrclrchtr/supi-review")).toBe(false);
  });

  it("labels path-loaded and auto-discovered sources readably and aligns columns", () => {
    const analysis = makeAnalysis({
      promptSections: [
        {
          name: "project_context",
          tokens: 100,
          source: "pi",
          owner: null,
          parts: [
            {
              name: "/a/very/long/path/to/the/workspace/root/CLAUDE.md",
              tokens: 60,
              source: "pi",
              owner: null,
            },
            { name: "dev-skill", tokens: 30, source: "..", owner: null },
            { name: "found-skill", tokens: 10, source: "auto", owner: null },
          ],
        },
      ],
    });
    const lines = formatContextReport(analysis, plainTheme, 100);
    const rows = ["CLAUDE.md", "dev-skill", "found-skill"].map(
      (name) => lines.find((l) => l.includes(name)) ?? "",
    );

    expect(rows[1]).toContain("local:..");
    expect(rows[2]).toContain("auto-discovered");
    // Token columns line up even when a name or label is longer than the others.
    const tokenEnds = rows.map((row) => row.search(/\d+\s+[\d.]+%$/));
    expect(new Set(tokenEnds).size).toBe(1);
  });

  it("limits section parts and tool declarations in preview and lists all in full mode", () => {
    const parts = Array.from({ length: 7 }, (_, index) => ({
      name: `tool_${index}`,
      tokens: 10,
      source: "pi",
      owner: null,
    }));
    const tools = Array.from({ length: 10 }, (_, index) => ({
      name: `decl_${index}`,
      tokens: 100 - index,
      source: "pi",
      owner: null,
      activation: { kind: "default" as const, causes: [] },
    }));
    const analysis = makeAnalysis({
      promptSections: [{ name: "rules", tokens: 70, source: "pi", owner: null, parts }],
      toolDeclarations: tools,
    });

    const preview = formatContextReport(analysis, plainTheme, 120, "preview");
    const full = formatContextReport(analysis, plainTheme, 120, "full");

    expect(has(preview, "tool_6")).toBe(false);
    expect(has(preview, "decl_9")).toBe(false);
    expect(has(preview, "run /supi-context full")).toBe(true);
    expect(has(full, "tool_6")).toBe(true);
    expect(has(full, "decl_9")).toBe(true);
    expect(has(full, "run /supi-context full")).toBe(false);
  });

  it("separates instruction files from other context files", () => {
    const lines = formatContextReport(makeAnalysis(), plainTheme, 160);
    const instructionHeader = lines.findIndex((l) => l.includes("Instruction Files"));
    const contextHeader = lines.findIndex((l) => l.includes("Context Files (system prompt)"));

    expect(instructionHeader).toBeGreaterThanOrEqual(0);
    expect(contextHeader).toBeGreaterThanOrEqual(0);
    expect(lines[instructionHeader + 1]).toContain("AGENTS.md");
    expect(lines[contextHeader + 1]).toContain("docs/readme.md");
  });

  it("shows injected files only when present", () => {
    expect(has(formatContextReport(makeAnalysis(), plainTheme), "turn 3")).toBe(true);
    expect(
      has(
        formatContextReport(makeAnalysis({ injectedFiles: [] }), plainTheme),
        "injected · supi-claude-md",
      ),
    ).toBe(false);
  });

  it("shows the compaction note only when compaction is present", () => {
    expect(
      has(formatContextReport(makeAnalysis({ compacted: true }), mockTheme), "Compaction present"),
    ).toBe(true);
    expect(has(formatContextReport(makeAnalysis(), mockTheme), "Compaction present")).toBe(false);
  });

  it("renders provider sections when present", () => {
    const lines = formatContextReport(
      makeAnalysis({
        providerSections: [
          { id: "lsp", label: "LSP", data: { rewrites: 5 } },
          { id: "cache", label: "Cache", data: { hits: 10 } },
        ],
      }),
      mockTheme,
    );

    expect(has(lines, "LSP")).toBe(true);
    expect(has(lines, "[text]rewrites[/text]")).toBe(true);
    expect(has(lines, "Cache")).toBe(true);
  });
});

describe("ContextReportComponent", () => {
  it("renders a stored report from an earlier version as a notice instead of failing", () => {
    const legacy = {
      ...makeAnalysis(),
      promptSections: undefined,
      systemPromptBreakdown: {},
    } as unknown as ContextAnalysis;

    const lines = new ContextReportComponent(legacy, plainTheme).render(100);

    expect(lines.join("\n")).toContain("earlier SuPi version");
  });
});
