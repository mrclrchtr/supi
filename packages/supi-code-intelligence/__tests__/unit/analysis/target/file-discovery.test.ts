import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  completedCodeQuery,
  type DocumentCodeSymbol,
  type SemanticProvider,
  type StructuralProvider,
  unavailableCodeQuery,
} from "@mrclrchtr/supi-code-runtime/api";
import type { DocumentSymbol } from "@mrclrchtr/supi-lsp/api";
import { createLspSemanticProvider } from "@mrclrchtr/supi-lsp/provider/lsp-semantic-provider";
import type { TreeSitterService } from "@mrclrchtr/supi-tree-sitter/api";
import { createTreeSitterProvider } from "@mrclrchtr/supi-tree-sitter/provider/tree-sitter-provider";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveFileOutline } from "../../../../src/analysis/target/file.ts";
import { createWorkspaceLspRuntimeFake } from "../../../helpers/workspace-runtime-fake.ts";

let cwd: string;
let file: string;

beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), "target-file-discovery-"));
  file = path.join(cwd, "sample.ts");
  writeFileSync(file, "export class Box { method() {} }\nconst helper = () => {};\n");
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

describe("file outline discovery", () => {
  it("merges before deterministic level ranking across provider order", async () => {
    const semanticSymbols: DocumentCodeSymbol[] = [
      {
        name: "Box",
        kind: "Class",
        file,
        declarationAnchor: { line: 1, character: 1 },
        nameAnchor: { line: 1, character: 14 },
        container: null,
        level: "top-level",
      },
      {
        name: "method",
        kind: "Method",
        file,
        declarationAnchor: { line: 1, character: 20 },
        nameAnchor: { line: 1, character: 20 },
        container: "Box",
        level: "member",
      },
      {
        name: "helper",
        kind: "Variable",
        file,
        declarationAnchor: { line: 2, character: 1 },
        nameAnchor: { line: 2, character: 7 },
        container: null,
        level: "top-level",
      },
    ];
    const outline = [
      {
        name: "Box",
        kind: "class",
        startLine: 1,
        startCharacter: 1,
        endLine: 1,
        endCharacter: 33,
        children: [
          {
            name: "method",
            kind: "method",
            startLine: 1,
            startCharacter: 20,
            endLine: 1,
            endCharacter: 31,
          },
        ],
      },
      {
        name: "helper",
        kind: "function",
        startLine: 2,
        startCharacter: 1,
        endLine: 2,
        endCharacter: 25,
      },
    ];

    const outcome = await resolveFileOutline(file, cwd, {
      semantic: semanticProvider(semanticSymbols),
      structural: structuralProvider(outline),
    });

    expect(outcome.kind).toBe("resolved");
    if (outcome.kind !== "resolved") return;
    expect(outcome.outline.targets).toHaveLength(3);
    expect(outcome.outline.targets.map((target) => [target.name, target.container])).toEqual([
      ["Box", null],
      ["helper", null],
      ["method", "Box"],
    ]);
    expect(outcome.outline.unknownLevelCount).toBe(0);
    expect(outcome.outline.targets[0]).toMatchObject({
      confidence: "semantic",
      anchorKind: "name",
      displayCharacter: 14,
      provenance: ["semantic", "structural"] as const,
    });
    expect(outcome.outline.targets[2]).toMatchObject({
      confidence: "semantic",
      anchorKind: "name",
      provenance: ["semantic", "structural"] as const,
    });

    const reversed = await resolveFileOutline(file, cwd, {
      semantic: semanticProvider([...semanticSymbols].reverse()),
      structural: structuralProvider([...outline].reverse()),
    });
    expect(reversed.kind).toBe("resolved");
    if (reversed.kind !== "resolved") return;
    expect(
      reversed.outline.targets.map(({ name, container, provenance }) => ({
        name,
        container,
        provenance,
      })),
    ).toEqual(
      outcome.outline.targets.map(({ name, container, provenance }) => ({
        name,
        container,
        provenance,
      })),
    );
    expect(reversed.outline.unknownLevelCount).toBe(outcome.outline.unknownLevelCount);
  });

  it("uses a known structural level to refine a flat semantic observation", async () => {
    const semantic = semanticProvider([
      {
        name: "outer",
        kind: "Class",
        file,
        declarationAnchor: { line: 1, character: 1 },
        nameAnchor: { line: 1, character: 10 },
        container: null,
        level: "top-level",
      },
      {
        name: "nested",
        kind: "Property",
        file,
        declarationAnchor: { line: 1, character: 20 },
        nameAnchor: { line: 1, character: 26 },
        container: null,
        level: "unknown",
      },
    ]);
    const structural = structuralProvider([
      {
        name: "outer",
        kind: "class",
        startLine: 1,
        startCharacter: 1,
        endLine: 1,
        endCharacter: 40,
        children: [
          {
            name: "nested",
            kind: "property",
            startLine: 1,
            startCharacter: 20,
            endLine: 1,
            endCharacter: 35,
          },
        ],
      },
    ]);

    const outcome = await resolveFileOutline(file, cwd, { semantic, structural });

    expect(outcome.kind).toBe("resolved");
    if (outcome.kind !== "resolved") return;
    expect(outcome.outline.targets.map((target) => target.name)).toEqual(["outer", "nested"]);
    expect(outcome.outline.targets[1]).toMatchObject({
      container: "outer",
      provenance: ["semantic", "structural"] as const,
    });
    expect(outcome.outline.unknownLevelCount).toBe(0);
  });

  it("deduplicates declarations emitted through the real provider adapters", async () => {
    const documentSymbols: DocumentSymbol[] = [
      {
        name: "Box",
        kind: 5,
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 33 } },
        selectionRange: { start: { line: 0, character: 13 }, end: { line: 0, character: 16 } },
        children: [
          {
            name: "method",
            kind: 6,
            range: { start: { line: 0, character: 19 }, end: { line: 0, character: 31 } },
            selectionRange: {
              start: { line: 0, character: 19 },
              end: { line: 0, character: 25 },
            },
          },
        ],
      },
      {
        name: "helper",
        kind: 13,
        range: { start: { line: 1, character: 0 }, end: { line: 1, character: 24 } },
        selectionRange: { start: { line: 1, character: 6 }, end: { line: 1, character: 12 } },
      },
    ];
    const semantic = createLspSemanticProvider(
      createWorkspaceLspRuntimeFake({
        getOpenDocumentContent: () => null,
        documentSymbols: async () => completedCodeQuery(documentSymbols),
      }),
    );
    const structural = createTreeSitterProvider({
      outline: async () => ({
        kind: "success",
        data: [
          {
            name: "Box",
            kind: "class",
            range: { startLine: 1, startCharacter: 1, endLine: 1, endCharacter: 33 },
            children: [
              {
                name: "method",
                kind: "method",
                range: { startLine: 1, startCharacter: 20, endLine: 1, endCharacter: 31 },
              },
            ],
          },
          {
            name: "helper",
            kind: "function",
            range: { startLine: 2, startCharacter: 1, endLine: 2, endCharacter: 25 },
          },
        ],
      }),
    } as unknown as TreeSitterService);

    const outcome = await resolveFileOutline(file, cwd, { semantic, structural });

    expect(outcome.kind).toBe("resolved");
    if (outcome.kind !== "resolved") return;
    expect(outcome.outline.targets.map((target) => target.name)).toEqual([
      "Box",
      "helper",
      "method",
    ]);
    expect(outcome.outline.unknownLevelCount).toBe(0);
    expect(outcome.outline.targets.every((target) => target.confidence === "semantic")).toBe(true);
    expect(outcome.outline.targets.every((target) => target.provenance.length === 2)).toBe(true);
  });

  it("lists class members but only counts declarations inside function bodies", async () => {
    // class Box { method() { const inner = 1; } }  function run() { const step = 2; }
    const symbol = (
      name: string,
      kind: DocumentSymbol["kind"],
      line: number,
      children?: DocumentSymbol[],
    ): DocumentSymbol => ({
      name,
      kind,
      range: { start: { line, character: 0 }, end: { line, character: 30 } },
      selectionRange: { start: { line, character: 2 }, end: { line, character: 8 } },
      ...(children ? { children } : {}),
    });
    const documentSymbols: DocumentSymbol[] = [
      symbol("Box", 5, 0, [symbol("method", 6, 1, [symbol("inner", 13, 2)])]),
      symbol("run", 12, 4, [symbol("step", 13, 5)]),
    ];
    const semantic = createLspSemanticProvider(
      createWorkspaceLspRuntimeFake({
        getOpenDocumentContent: () => null,
        documentSymbols: async () => completedCodeQuery(documentSymbols),
      }),
    );
    const range = (line: number) => ({
      startLine: line,
      startCharacter: 1,
      endLine: line,
      endCharacter: 31,
    });
    const structural = createTreeSitterProvider({
      outline: async () => ({
        kind: "success",
        data: [
          {
            name: "Box",
            kind: "class",
            range: range(1),
            children: [
              {
                name: "method",
                kind: "method",
                range: range(2),
                children: [{ name: "inner", kind: "variable", range: range(3) }],
              },
            ],
          },
          {
            name: "run",
            kind: "function",
            range: range(5),
            children: [{ name: "step", kind: "variable", range: range(6) }],
          },
        ],
      }),
    } as unknown as TreeSitterService);

    for (const providers of [{ semantic }, { structural }, { semantic, structural }]) {
      const outcome = await resolveFileOutline(file, cwd, providers);
      expect(outcome.kind).toBe("resolved");
      if (outcome.kind !== "resolved") return;
      const levels = Object.fromEntries(
        outcome.outline.targets.map((target) => [
          target.name,
          (target as unknown as { level: string }).level,
        ]),
      );
      // Members stay listed with handles; the two locals are only counted.
      expect(levels).toEqual({ Box: "top-level", run: "top-level", method: "member" });
      expect(outcome.outline.notListed.localDeclarations).toBe(2);
    }
  });

  it("prioritizes only proven top-level declarations after merging provider evidence", async () => {
    const semantic = semanticProvider([
      {
        name: "nestedEarly",
        kind: "Property",
        file,
        declarationAnchor: { line: 1, character: 1 },
        nameAnchor: { line: 1, character: 7 },
        container: "Outer",
        level: "member",
      },
      {
        name: "unknownMiddle",
        kind: "Variable",
        file,
        declarationAnchor: { line: 2, character: 1 },
        nameAnchor: { line: 2, character: 7 },
        container: null,
        level: "unknown",
      },
      {
        name: "laterTopLevel",
        kind: "Function",
        file,
        declarationAnchor: { line: 3, character: 1 },
        nameAnchor: { line: 3, character: 17 },
        container: null,
        level: "unknown",
      },
    ]);
    const structural = structuralProvider([
      {
        name: "laterTopLevel",
        kind: "function",
        startLine: 3,
        startCharacter: 1,
        endLine: 3,
        endCharacter: 30,
      },
    ]);

    const outcome = await resolveFileOutline(file, cwd, { semantic, structural });

    expect(outcome.kind).toBe("resolved");
    if (outcome.kind !== "resolved") return;
    expect(outcome.outline.targets.map((target) => target.name)).toEqual([
      "laterTopLevel",
      "nestedEarly",
      "unknownMiddle",
    ]);
    expect(outcome.outline.targets[0]?.provenance).toEqual(["semantic", "structural"]);
    expect(outcome.outline.unknownLevelCount).toBe(1);
  });

  it("keeps outline confidence at the weakest member while retaining discovery provenance", async () => {
    const outcome = await resolveFileOutline(file, cwd, {
      semantic: semanticProvider([]),
      structural: structuralProvider([
        {
          name: "Box",
          kind: "class",
          startLine: 1,
          startCharacter: 1,
          endLine: 1,
          endCharacter: 33,
        },
      ]),
    });

    expect(outcome).toMatchObject({
      kind: "resolved",
      outline: {
        confidence: "structural",
        discoveryProvenance: ["semantic", "structural"],
        targets: [{ confidence: "structural", provenance: ["structural"] }],
      },
    });
  });

  it("returns a successful empty outline after complete enumeration", async () => {
    const outcome = await resolveFileOutline(file, cwd, {
      semantic: semanticProvider([]),
      structural: structuralProvider([]),
    });

    expect(outcome).toMatchObject({
      kind: "resolved",
      outline: {
        targets: [],
        confidence: "semantic",
        discoveryProvenance: ["semantic", "structural"],
        unknownLevelCount: 0,
      },
    });
  });

  it("keeps recovered structural targets and marks the outline partial", async () => {
    const structural: StructuralProvider = {
      ...structuralProvider([]),
      outline: async () => ({
        kind: "partial",
        file,
        reason: "Tree-sitter recovered syntax.",
        errorRanges: [
          {
            start: { line: 1, character: 3 },
            end: { line: 1, character: 3 },
          },
        ],
        data: [
          {
            name: "Box",
            kind: "class",
            startLine: 1,
            startCharacter: 14,
            endLine: 1,
            endCharacter: 33,
          },
        ],
      }),
    };
    const outcome = await resolveFileOutline(file, cwd, { structural });
    expect(outcome.kind).toBe("resolved");
    if (outcome.kind !== "resolved") return;
    expect(outcome.outline.targets.map((target) => target.name)).toContain("Box");
    expect(outcome.outline.partial).toEqual({
      reason: "Tree-sitter recovered syntax.",
      errorRanges: [
        {
          start: { line: 1, character: 3 },
          end: { line: 1, character: 3 },
        },
      ],
    });
  });

  it("returns unavailable discovery when neither provider can enumerate", async () => {
    const outcome = await resolveFileOutline(file, cwd, {
      semantic: semanticProvider(null),
      structural: structuralProvider(null),
    });

    expect(outcome).toEqual({
      kind: "unavailable",
      message: "Declaration discovery is unavailable for `sample.ts`.",
    });
  });
});

function semanticProvider(symbols: DocumentCodeSymbol[] | null): SemanticProvider {
  return {
    documentSymbols: async () =>
      symbols === null ? unavailableCodeQuery("unavailable") : completedCodeQuery(symbols),
    workspaceSymbols: async () => completedCodeQuery([]),
    references: async () => completedCodeQuery([]),
    implementation: async () => completedCodeQuery([]),
  };
}

function structuralProvider(
  outline: Array<{
    name: string;
    kind: string;
    startLine: number;
    startCharacter: number;
    endLine: number;
    endCharacter: number;
    children?: unknown[];
  }> | null,
): StructuralProvider {
  return {
    outline: async () =>
      outline === null
        ? { kind: "runtime-error", message: "unavailable" }
        : { kind: "success", data: outline as never },
    exports: async () => ({ kind: "success", data: [] }),
    imports: async () => ({ kind: "success", data: [] }),
    calleesAt: async () => ({ kind: "runtime-error", message: "unused" }),
    nodeAt: async () => ({ kind: "runtime-error", message: "unused" }),
    callSites: async () => ({ kind: "success", data: [] }),
  };
}
