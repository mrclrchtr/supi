// Wire-shape integrity for every registered SuPi tool schema, plus the completeness and
// coherence of each spec's annotation hints.
//
// Provider APIs reject function schemas whose top level is not a plain
// object, and a corrupted build (for example an import cycle that leaves a
// schema binding undefined at module-evaluation time) can emit `required`
// entries with no matching `properties` entry. Biome's noImportCycles guards
// the root cause statically; this test asserts the emitted shape directly so
// any future corruption surface fails verification regardless of cause.

import { describe, expect, it } from "vitest";
import { reviewChildSpecs, toolDirectories } from "./helpers/tool-audit.mjs";

async function collectTools() {
  const tools = [];
  for (const { pkg, name, path } of toolDirectories) {
    const module = await import(`${path}/spec.ts`);
    const specs = Object.values(module).filter(
      (value) => typeof value === "object" && value?.name === name,
    );
    expect(specs, `${pkg} :: ${name} must export one matching spec`).toHaveLength(1);
    let [spec] = specs;
    // Use real factories without requiring a configured profile catalogue or an installed CLI.
    if (name === "agent_run") spec = { ...spec, parameters: module.buildAgentRunParameters() };
    if (name === "consulting_run") {
      spec = { ...spec, parameters: module.buildConsultingRunParameters("test", ["model"]) };
    }
    tools.push({ pkg, name, spec });
  }
  for (const spec of await reviewChildSpecs()) {
    tools.push({ pkg: "supi-review", name: spec.name, spec });
  }
  return tools;
}

// Some decoders match the whole string. A bare nonblank search then allows only one character.
function unsafeNonblankPatterns(node, path) {
  if (!node || typeof node !== "object") return [];
  if (
    ["\\S", "[^\\s]"].includes(node.pattern) &&
    node.maxLength !== 1 &&
    !node.enum &&
    !("const" in node)
  ) {
    return [path];
  }
  return Object.entries(node).flatMap(([key, child]) =>
    unsafeNonblankPatterns(child, `${path}.${key}`),
  );
}

describe("tool schema wire integrity", () => {
  it("rejects bare nonblank character searches in multi-character fields", {
    timeout: 20_000,
  }, async () => {
    const tools = await collectTools();
    const schemas = await import("../../packages/supi-review/src/tool/review_run/schemas.ts");
    for (const name of [
      "reviewFollowUpSubmissionSchema",
      "reassessmentSubmissionSchema",
      "verificationSubmissionSchema",
    ]) {
      tools.push({ pkg: "supi-review", name, spec: { parameters: schemas[name] } });
    }
    const unsafe = tools.flatMap(({ pkg, name, spec }) =>
      unsafeNonblankPatterns(JSON.parse(JSON.stringify(spec.parameters)), `${pkg}/${name}`),
    );
    expect(unsafe).toEqual([]);
  });

  it("emits a provider-valid object schema for every registered tool", {
    timeout: 20_000,
  }, async () => {
    const tools = await collectTools();

    for (const { pkg, name, spec } of tools) {
      expect(spec.parameters, `${pkg} :: ${name} has no parameter schema`).toBeDefined();
      // Serialize exactly as the provider request does.
      const schema = JSON.parse(JSON.stringify(spec.parameters));
      expect(schema.type, `${pkg} :: ${name} top-level type`).toBe("object");
      for (const combinator of ["anyOf", "oneOf", "allOf", "enum", "const", "not"]) {
        expect(schema[combinator], `${pkg} :: ${name} top-level ${combinator}`).toBeUndefined();
      }

      // TypeBox keeps "~kind"/"~optional" non-enumerable. Spreading a schema into a plain
      // object and wrapping it in Type.Optional() makes the marker enumerable, so it would
      // reach the provider as an unknown keyword.
      expect(JSON.stringify(schema), `${pkg} :: ${name} leaks a TypeBox marker`).not.toContain(
        '"~',
      );

      const properties = schema.properties ?? {};
      for (const required of schema.required ?? []) {
        expect(
          properties,
          `${pkg} :: ${name} required "${required}" missing from properties`,
        ).toHaveProperty(required);
      }
      for (const [property, value] of Object.entries(properties)) {
        expect(value, `${pkg} :: ${name} property "${property}" is not a schema object`).toEqual(
          expect.any(Object),
        );
        const hasShape =
          typeof value.type === "string" ||
          "anyOf" in value ||
          "oneOf" in value ||
          "enum" in value ||
          "const" in value;
        expect(hasShape, `${pkg} :: ${name} property "${property}" lacks a schema shape`).toBe(
          true,
        );
      }
    }
  });

  it("declares a complete, coherent annotation set on every registered tool", {
    timeout: 20_000,
  }, async () => {
    const tools = await collectTools();

    for (const { pkg, name, spec } of tools) {
      const hints = spec.annotations;
      const label = `${pkg} :: ${name}`;
      // Missing hints fall back to the pessimistic MCP defaults, so every hint must be explicit.
      for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"]) {
        expect(typeof hints?.[hint], `${label} ${hint}`).toBe("boolean");
      }
      if (hints.readOnlyHint) {
        expect(hints.destructiveHint, `${label} read-only yet destructive`).toBe(false);
        expect(hints.idempotentHint, `${label} read-only yet not idempotent`).toBe(true);
      }
      // Web tools and external consultations reach services outside the workspace.
      if (name.startsWith("web_") || name === "consulting_run") {
        expect(hints.openWorldHint, `${label} openWorldHint`).toBe(true);
      }
    }

    const byName = new Map(tools.map(({ name, spec }) => [name, spec.annotations]));
    // The only SuPi tool that overwrites workspace files.
    expect(byName.get("code_refactor_apply")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    // Plans preview edits without writing files.
    expect(byName.get("code_refactor_plan")).toMatchObject({ readOnlyHint: true });
  });
});
