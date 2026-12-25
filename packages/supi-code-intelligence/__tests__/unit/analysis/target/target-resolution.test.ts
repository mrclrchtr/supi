import * as path from "node:path";
import {
  type CodeQueryResult,
  completedCodeQuery,
  partialCodeQuery,
  type SemanticProvider as SemanticSubstrate,
  unavailableCodeQuery,
} from "@mrclrchtr/supi-code-runtime/api";
import { toLspPosition } from "@mrclrchtr/supi-lsp/api";
import { describe, expect, it, vi } from "vitest";
import { normalizePath } from "../../../../src/analysis/search/paths.ts";
import { resolveSymbolTarget as resolveSymbolTargetImpl } from "../../../../src/analysis/target/symbol.ts";

function resolveSymbolTarget(
  symbol: string,
  cwd: string,
  semantic: SemanticSubstrate,
  options?: Parameters<typeof resolveSymbolTargetImpl>[3],
) {
  return resolveSymbolTargetImpl(symbol, cwd, normalizeSemanticProvider(semantic), options);
}

function normalizeSemanticProvider(semantic: SemanticSubstrate): SemanticSubstrate {
  return {
    ...semantic,
    workspaceSymbols: async (...args) => normalizeList(await semantic.workspaceSymbols(...args)),
    documentSymbols: async (...args) => normalizeList(await semantic.documentSymbols(...args)),
  };
}

function normalizeList<T>(value: CodeQueryResult<T[]> | T[] | null): CodeQueryResult<T[]> {
  if (value === null) return unavailableCodeQuery("LSP unavailable");
  if (!Array.isArray(value)) return value;
  return completedCodeQuery(value);
}

describe("normalizePath", () => {
  it("resolves relative path against cwd", () => {
    const result = normalizePath("src/index.ts", "/project");
    expect(result).toBe(path.resolve("/project", "src/index.ts"));
  });

  it("preserves leading @ from path", () => {
    const result = normalizePath("@src/index.ts", "/project");
    expect(result).toBe(path.resolve("/project", "@src/index.ts"));
  });

  it("resolves absolute path as-is", () => {
    const result = normalizePath("/absolute/path.ts", "/project");
    expect(result).toBe("/absolute/path.ts");
  });
});

describe("toLspPosition (formerly toZeroBased)", () => {
  it("converts 1-based to 0-based", () => {
    const pos = toLspPosition(10, 5);
    expect(pos.line).toBe(9);
    expect(pos.character).toBe(4);
  });

  it("handles line 1, character 1", () => {
    const pos = toLspPosition(1, 1);
    expect(pos.line).toBe(0);
    expect(pos.character).toBe(0);
  });
});

describe("resolveSymbolTarget", () => {
  it("forwards resolved scope and request control to semantic discovery", async () => {
    const workspaceSymbols = vi.fn().mockResolvedValue(completedCodeQuery([]));
    const control = { deadline: Date.now() + 1_000 };

    await resolveSymbolTarget(
      "Widget",
      "/project",
      {
        workspaceSymbols,
      } as unknown as SemanticSubstrate,
      {
        path: "src",
        control,
      },
    );

    expect(workspaceSymbols).toHaveBeenCalledWith("Widget", control, ["/project/src"]);
  });

  it("points a complete empty search to structural search, not a code_resolve retry", async () => {
    const result = await resolveSymbolTarget(
      "handleHello",
      "/project",
      { workspaceSymbols: vi.fn().mockResolvedValue(completedCodeQuery([])) } as never,
      { path: "supabase" },
    );

    expect(result.kind).toBe("error");
    const message = result.kind === "error" ? result.message : "";
    expect(message).toContain("Symbol not found: `handleHello` in path `supabase`.");
    expect(message).toContain("projects the language server has loaded");
    expect(message).toContain("`code_find` with `search.ast`");
    expect(message).not.toContain("Try `code_resolve` to search");
  });

  it("does not report not-found when route evidence is incomplete", async () => {
    const result = await resolveSymbolTarget("Widget", "/project", {
      workspaceSymbols: vi
        .fn()
        .mockResolvedValue(partialCodeQuery([], "typescript route recovery exhausted")),
    } as unknown as SemanticSubstrate);

    expect(result).toEqual({
      kind: "unavailable",
      reason: "Symbol discovery for `Widget` is incomplete: typescript route recovery exhausted",
    });
  });

  it("returns unavailable when semantic symbol discovery is unavailable", async () => {
    const result = await resolveSymbolTarget("Widget", "/project", {
      workspaceSymbols: vi.fn().mockResolvedValue(null),
    } as unknown as SemanticSubstrate);

    expect(result.kind).toBe("unavailable");
    if (result.kind === "unavailable") {
      expect(result.reason).toContain("is unavailable");
    }
  });

  it("returns disambiguation from semantic workspace symbols without text-search fallback", async () => {
    const result = await resolveSymbolTarget("Widget", "/project", {
      workspaceSymbols: vi.fn().mockResolvedValue([
        {
          name: "Widget",
          kind: "Class",
          file: "/project/src/a.ts",
          declarationAnchor: { line: 2, character: 3 },
          container: null,
        },
        {
          name: "Widget",
          kind: "Class",
          file: "/project/src/b.ts",
          declarationAnchor: { line: 5, character: 2 },
          container: null,
        },
      ]),
    } as unknown as SemanticSubstrate);

    expect(result.kind).toBe("disambiguation");
    if (result.kind === "disambiguation") {
      expect(result.candidates).toHaveLength(2);
      expect(result.candidates[0]?.file).toContain("src/");
      expect(result.candidateEvidence).toMatchObject({
        key: "target.candidates",
        completeness: "complete",
        totalCount: 2,
        omittedCount: 0,
        partialReason: null,
      });
    }
  });

  it("returns disambiguation for single rangeless candidate instead of promoting to single match", async () => {
    // A rangeless candidate has line=0,char=0 (URI-only workspace symbol)
    const result = await resolveSymbolTarget("Thing", "/project", {
      workspaceSymbols: vi.fn().mockResolvedValue([
        {
          name: "Thing",
          kind: "Interface",
          file: "/project/src/types/index.ts",
          declarationAnchor: { line: 0, character: 0 },
          container: null,
        },
      ]),
    } as unknown as SemanticSubstrate);

    // Should NOT be resolved (rangeless has no usable position)
    expect(result.kind).toBe("disambiguation");
  });

  it("falls back to the workspace-symbol anchor when document symbols have multiple exact matches", async () => {
    const result = await resolveSymbolTarget("Thing", "/project", {
      workspaceSymbols: vi.fn().mockResolvedValue([
        {
          name: "Thing",
          kind: "Function",
          file: "/project/src/types/index.ts",
          declarationAnchor: { line: 2, character: 3 },
          container: null,
        },
      ]),
      documentSymbols: vi.fn().mockResolvedValue([
        {
          name: "Thing",
          kind: "Function",
          file: "/project/src/types/index.ts",
          declarationAnchor: { line: 10, character: 5 },
          container: null,
        },
        {
          name: "Thing",
          kind: "Function",
          file: "/project/src/types/index.ts",
          declarationAnchor: { line: 20, character: 7 },
          container: null,
        },
      ]),
    } as unknown as SemanticSubstrate);

    expect(result.kind).toBe("resolved");
    if (result.kind === "resolved") {
      expect(result.target.displayLine).toBe(2);
      expect(result.target.displayCharacter).toBe(3);
    }
  });

  it("falls back to the workspace-symbol anchor when the refined document symbol is rangeless", async () => {
    const result = await resolveSymbolTarget("Thing", "/project", {
      workspaceSymbols: vi.fn().mockResolvedValue([
        {
          name: "Thing",
          kind: "Function",
          file: "/project/src/types/index.ts",
          declarationAnchor: { line: 2, character: 3 },
          container: null,
        },
      ]),
      documentSymbols: vi.fn().mockResolvedValue([
        {
          name: "Thing",
          kind: "Function",
          file: "/project/src/types/index.ts",
          declarationAnchor: { line: 0, character: 0 },
          container: null,
        },
      ]),
    } as unknown as SemanticSubstrate);

    expect(result.kind).toBe("resolved");
    if (result.kind === "resolved") {
      expect(result.target.displayLine).toBe(2);
      expect(result.target.displayCharacter).toBe(3);
    }
  });

  it("falls back to the workspace-symbol anchor when document symbol lookup throws", async () => {
    const result = await resolveSymbolTarget("Thing", "/project", {
      workspaceSymbols: vi.fn().mockResolvedValue([
        {
          name: "Thing",
          kind: "Function",
          file: "/project/src/types/index.ts",
          declarationAnchor: { line: 2, character: 3 },
          container: null,
        },
      ]),
      documentSymbols: vi.fn().mockRejectedValue(new Error("LSP failed")),
    } as unknown as SemanticSubstrate);

    expect(result.kind).toBe("resolved");
    if (result.kind === "resolved") {
      expect(result.target.displayLine).toBe(2);
      expect(result.target.displayCharacter).toBe(3);
    }
  });

  it("falls back to the workspace-symbol anchor when document symbol lookup is empty", async () => {
    const result = await resolveSymbolTarget("Thing", "/project", {
      workspaceSymbols: vi.fn().mockResolvedValue([
        {
          name: "Thing",
          kind: "Function",
          file: "/project/src/types/index.ts",
          declarationAnchor: { line: 2, character: 3 },
          container: null,
        },
      ]),
      documentSymbols: vi.fn().mockResolvedValue([]),
    } as unknown as SemanticSubstrate);

    expect(result.kind).toBe("resolved");
    if (result.kind === "resolved") {
      expect(result.target.displayLine).toBe(2);
      expect(result.target.displayCharacter).toBe(3);
    }
  });

  it("uses symbolKind as an exact provider-kind filter", async () => {
    const result = await resolveSymbolTarget(
      "Widget",
      "/project",
      {
        workspaceSymbols: vi.fn().mockResolvedValue([
          {
            name: "Widget",
            kind: "Class",
            file: "/project/src/class.ts",
            declarationAnchor: { line: 1, character: 1 },
            container: null,
          },
          {
            name: "Widget",
            kind: "Variable",
            file: "/project/src/value.ts",
            declarationAnchor: { line: 2, character: 3 },
            container: null,
          },
        ]),
      } as unknown as SemanticSubstrate,
      { kind: "variable" },
    );

    expect(result).toMatchObject({
      kind: "resolved",
      target: { file: "/project/src/value.ts", kind: "Variable" },
    });
  });

  it("returns bounded query-candidate evidence when no provider kind matches", async () => {
    const result = await resolveSymbolTarget(
      "Widget",
      "/project",
      {
        workspaceSymbols: vi.fn().mockResolvedValue([
          {
            name: "Widget",
            kind: "Variable",
            file: "/project/src/a.ts",
            declarationAnchor: { line: 1, character: 1 },
            container: null,
          },
          {
            name: "Widget",
            kind: "Interface",
            file: "/project/src/b.ts",
            declarationAnchor: { line: 2, character: 1 },
            container: null,
          },
        ]),
      } as unknown as SemanticSubstrate,
      { kind: "class", maxResults: 1 },
    );

    expect(result).toMatchObject({
      kind: "kind-mismatch",
      requestedKind: "class",
      candidates: [{ name: "Widget", kind: "Variable", rank: 1 }],
      candidateEvidence: {
        key: "target.candidates",
        completeness: "capped",
        totalCount: 2,
        shownCount: 1,
        omittedCount: 1,
        partialReason: null,
      },
    });
    if (result.kind === "kind-mismatch") {
      expect(result.candidates[0]).not.toHaveProperty("reason");
    }
  });

  it("preserves provider-limited candidate completeness", async () => {
    const result = await resolveSymbolTarget(
      "Widget",
      "/project",
      {
        workspaceSymbols: vi.fn().mockResolvedValue(
          partialCodeQuery(
            [
              {
                name: "Widget",
                kind: "Class",
                file: "/project/src/a.ts",
                declarationAnchor: { line: 1, character: 1 },
                container: null,
              },
              {
                name: "Widget",
                kind: "Class",
                file: "/project/src/b.ts",
                declarationAnchor: { line: 2, character: 1 },
                container: null,
              },
            ],
            "one workspace-symbol route failed",
          ),
        ),
      } as unknown as SemanticSubstrate,
      { maxResults: 1 },
    );

    expect(result).toMatchObject({
      kind: "disambiguation",
      candidateEvidence: {
        key: "target.candidates",
        completeness: "partial",
        totalCount: null,
        shownCount: 1,
        omittedCount: 1,
        partialReason: "provider-limited",
      },
      candidates: [{ name: "Widget", rank: 1 }],
    });
  });

  // Tracer bullet for ADR 0003 — see docs/adr/0003-code-symbol-name-declaration-anchors.md
  it("refines ambiguous-symbol disambiguation candidates to the identifier (name) anchor, not the declaration (export) anchor", async () => {
    // Workspace symbols mimic toCodeSymbol (LSP SymbolInformation): only a
    // declaration anchor (the `export` keyword), no name anchor.
    // Document symbols mimic flattenDocumentSymbols (DocumentSymbol): a
    // declaration anchor plus a name anchor from selectionRange (identifier).
    const aDeclaration = { line: 10, character: 1 };
    const bDeclaration = { line: 20, character: 1 };
    const aNameAnchor = { line: 10, character: 23 };
    const bNameAnchor = { line: 20, character: 23 };

    const documentSymbols = vi.fn(async (file: string) => {
      if (file.endsWith("a.ts")) {
        return [
          {
            name: "dup",
            kind: "Function",
            file,
            declarationAnchor: aDeclaration,
            nameAnchor: aNameAnchor,
            container: null,
          },
        ];
      }
      if (file.endsWith("b.ts")) {
        return [
          {
            name: "dup",
            kind: "Function",
            file,
            declarationAnchor: bDeclaration,
            nameAnchor: bNameAnchor,
            container: null,
          },
        ];
      }
      return [];
    });

    const result = await resolveSymbolTarget("dup", "/project", {
      workspaceSymbols: vi.fn().mockResolvedValue([
        {
          name: "dup",
          kind: "Function",
          file: "/project/src/a.ts",
          declarationAnchor: aDeclaration,
          container: null,
        },
        {
          name: "dup",
          kind: "Function",
          file: "/project/src/b.ts",
          declarationAnchor: bDeclaration,
          container: null,
        },
      ]),
      documentSymbols,
    } as unknown as SemanticSubstrate);

    expect(result.kind).toBe("disambiguation");
    if (result.kind !== "disambiguation") return;
    expect(result.candidates).toHaveLength(2);
    // Invariant: each disambiguation candidate carries the refined name
    // (identifier) anchor (col 23), NOT the declaration anchor (col 1) the
    // workspace hit carries. The disambiguation path refines each candidate
    // via documentSymbols and anchorOf prefers nameAnchor.
    expect(result.candidates[0]?.character).toBe(aNameAnchor.character);
    expect(result.candidates[1]?.character).toBe(bNameAnchor.character);
  });
});
