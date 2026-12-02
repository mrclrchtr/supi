import { createPiMock, getTool, getTools } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it } from "vitest";
import codeIntelligenceExtension from "../../../src/extension.ts";
import { TARGET_SYMBOL_KINDS } from "../../../src/session/target-input.ts";
import { SYMBOL_KIND_GUIDELINE } from "../../../src/tool/symbol-kind-guideline.ts";
import { CODE_INTELLIGENCE_TOOL_NAMES } from "../../../src/types/index.ts";

function propertiesOf(tool: unknown): Record<string, unknown> {
  return (
    (
      tool as {
        parameters?: { properties?: Record<string, unknown> };
      }
    ).parameters?.properties ?? {}
  );
}

describe("focused code intelligence tool registration", () => {
  it("registers exactly the eight public code_* tools", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);

    const codeTools = getTools(pi)
      .map((tool) => tool.name)
      .filter((name) => name.startsWith("code_"));

    expect(codeTools.sort((left, right) => left.localeCompare(right))).toEqual(
      [...CODE_INTELLIGENCE_TOOL_NAMES].sort((left, right) => left.localeCompare(right)),
    );
    expect(codeTools).not.toContain("code_impact");
    expect(codeTools).not.toContain("code_relations");
  });

  it("registers every tool as executable", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);

    for (const name of CODE_INTELLIGENCE_TOOL_NAMES) {
      const tool = getTool(pi, name);
      expect(tool.name).toBe(name);
      expect(typeof tool.execute).toBe("function");
      expect(tool.description?.length).toBeGreaterThan(0);
    }
  });

  it("uses nested target selectors instead of legacy flat target fields", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);

    const renameOperation = propertiesOf(getTool(pi, "code_refactor_plan")).operation as {
      properties: { rename_symbol: { properties: Record<string, unknown> } };
    };
    for (const properties of [
      propertiesOf(getTool(pi, "code_resolve")),
      propertiesOf(getTool(pi, "code_graph")),
      renameOperation.properties.rename_symbol.properties,
    ]) {
      expect(properties).toHaveProperty("target");
      expect(properties).not.toHaveProperty("targetId");
      expect(properties).not.toHaveProperty("file");
      expect(properties).not.toHaveProperty("symbol");
      expect(properties).not.toHaveProperty("query");
    }
  });

  it("keeps point inspection and Orientation focus structurally nested", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);

    expect(propertiesOf(getTool(pi, "code_inspect"))).toHaveProperty("anchor");
    const orientation = propertiesOf(getTool(pi, "code_orientation"));
    expect(orientation).toHaveProperty("focus");
    expect(orientation).not.toHaveProperty("file");
    expect(orientation).not.toHaveProperty("line");
  });

  it("does not translate removed inputs through argument preparation", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);

    const removedInput = { query: "registerSettings", kind: "definition" };
    expect(getTool(pi, "code_find").prepareArguments?.(removedInput)).toBe(removedInput);
    expect(getTool(pi, "code_refactor_apply")).not.toHaveProperty("prepareArguments");
  });

  it("decodes a nested argument sent as a JSON string and leaves other strings to validation", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const prepare = getTool(pi, "code_resolve").prepareArguments;

    const target = { symbol: { query: "git", scope: "packages/supi-extras" } };
    expect(prepare?.({ target: JSON.stringify(target), maxResults: 3 })).toEqual({
      target,
      maxResults: 3,
    });

    for (const invalid of [{ target: "git" }, { target: "[1]" }, { target: "{broken" }]) {
      expect(prepare?.(invalid)).toBe(invalid);
    }
    expect(getTool(pi, "code_graph").prepareArguments?.({ relations: '["callees"]' })).toEqual({
      relations: ["callees"],
    });
  });

  it("keeps selection-critical distinctions in registered descriptions", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);

    const selectionContracts = [
      {
        name: "code_resolve",
        patterns: [
          /real symbol anchor/i,
          /target handles for later code tools/i,
          /does not search file text/i,
        ],
      },
      {
        name: "code_inspect",
        patterns: [/source location/i, /point-local facts/i, /not broad code context/i],
      },
      {
        name: "code_orientation",
        patterns: [/omit `focus` for workspace context/i, /instruction files/i],
      },
      {
        name: "code_find",
        patterns: [
          /workspace symbols in semantic mode/i,
          /names in AST mode/i,
          /does not switch to another search method/i,
        ],
      },
      {
        name: "code_graph",
        patterns: [/semantic references/i, /non-symbol-aware structural calls/i],
      },
      {
        name: "code_refactor_plan",
        patterns: [
          /store a semantic refactor preview without changing files/i,
          /do not fall back/i,
        ],
      },
      {
        name: "code_refactor_apply",
        patterns: [
          /freshness and edit-safety checks/i,
          /changed files.*new plan/i,
          /does not regenerate/i,
        ],
      },
      {
        name: "code_health",
        patterns: [
          /live diagnostics and language-server health/i,
          /refresh:true.*fresh diagnostic evidence/i,
          /diagnostic snapshots.*whole workspace/i,
          /server inventory and route-status counts.*workspace-wide/i,
        ],
      },
    ] as const;

    for (const { name, patterns } of selectionContracts) {
      const description = getTool(pi, name).description ?? "";
      for (const pattern of patterns) {
        expect(description, `${name} description`).toMatch(pattern);
      }
    }
  });

  it("keeps a short snippet for every registered tool", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);

    for (const name of CODE_INTELLIGENCE_TOOL_NAMES) {
      const snippet = getTool(pi, name).promptSnippet;
      expect(typeof snippet, `${name} promptSnippet`).toBe("string");
      if (typeof snippet !== "string") continue;

      expect(snippet.trim(), `${name} promptSnippet`).not.toBe("");
      expect(snippet.length, `${name} promptSnippet`).toBeLessThanOrEqual(80);
    }
  });

  it("names the owning tool in every guideline bullet", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);

    // Guidelines name an action the agent is about to take, not a tool category.
    expect((getTool(pi, "code_graph").promptGuidelines ?? []).join(" ")).toMatch(
      /before renaming, removing, or changing the signature/i,
    );
    expect((getTool(pi, "code_refactor_plan").promptGuidelines ?? []).join(" ")).toMatch(
      /rename a symbol across files/i,
    );
    expect((getTool(pi, "code_resolve").promptGuidelines ?? []).join(" ")).toMatch(
      /search pattern is one identifier/i,
    );
    expect((getTool(pi, "code_find").promptGuidelines ?? []).join(" ")).toMatch(
      /name contains a fragment/i,
    );
    expect((getTool(pi, "code_inspect").promptGuidelines ?? []).join(" ")).toMatch(
      /use code_health for broader diagnostics/i,
    );
    expect(getTool(pi, "code_health").promptGuidelines).toEqual([]);

    for (const name of CODE_INTELLIGENCE_TOOL_NAMES) {
      const guidelines: string[] = getTool(pi, name).promptGuidelines ?? [];
      for (const bullet of guidelines) {
        expect(bullet, `${name} guideline`).toContain(name);
      }
    }
  });

  it("lists symbolKind values in one shared guideline instead of every tool schema", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);

    // Pi drops repeated identical guidelines, so the list reaches the prompt once.
    const shared = TARGET_SYMBOL_KINDS.join(", ");
    for (const name of ["code_resolve", "code_graph", "code_orientation"]) {
      const tool = getTool(pi, name);
      const matches = (tool.promptGuidelines ?? []).filter((bullet: string) =>
        bullet.includes(shared),
      );
      expect(matches, `${name} guideline`).toEqual([SYMBOL_KIND_GUIDELINE]);
      expect(JSON.stringify(tool.parameters), `${name} schema`).not.toContain('"enum":["file"');
    }
  });

  it("uses an exact-one nested refactor operation and a plan-only apply input", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);

    const planner = propertiesOf(getTool(pi, "code_refactor_plan"));
    expect(Object.keys(planner)).toEqual(["operation"]);
    const operations = JSON.stringify(planner.operation);
    expect(operations).toContain("rename_symbol");
    expect(operations).toContain("code_action");
    expect(operations).toContain("source_action");
    expect(operations).not.toContain("update_imports");
    expect(operations).not.toContain("extract_function");
    expect(operations).not.toContain('"rename"');
    expect(operations).not.toContain("rename_file");
    expect(operations).not.toContain("move_file");

    expect(Object.keys(propertiesOf(getTool(pi, "code_refactor_apply")))).toEqual(["planId"]);
  });
});
