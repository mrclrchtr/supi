import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createRealSubstrateWorkspace,
  type RealSubstrateWorkspace,
} from "../helpers/real-substrate-workspace.ts";

/** Keep real plan and apply coverage without a separate verification toolchain. */
describe("TypeScript refactor planning and application", () => {
  let workspace: RealSubstrateWorkspace;
  const sources = {
    "model.ts": "export type Model = {\n  source: string;\n};\n",
    "read.tsx":
      'import type { Model } from "./model";\nexport const read = (model: Model) => model.source;\n',
    "create.ts":
      'import type { Model } from "./model";\nexport const item: Model = { source: "value" };\nexport const unrelated = { source: "other" };\n',
  };

  beforeAll(async () => {
    workspace = await createRealSubstrateWorkspace();
    for (const [file, source] of Object.entries(sources)) {
      writeFileSync(join(workspace.cwd, "src", file), source);
    }
  }, 30_000);

  afterAll(async () => {
    await workspace?.dispose();
  });

  it.each([
    ["model.ts", 4],
    ["read.tsx", 45],
  ] as const)("previews only the typed property rename from %s", async (file, character) => {
    const anchor = { file: join(workspace.cwd, "src", file), line: 2, character };
    const plan = await workspace.session.planRefactor(
      { operation: { rename_symbol: { target: { anchor }, newName: "origin" } } },
      { deadline: Date.now() + 15_000 },
    );
    if (plan.kind !== "completed") throw new Error(JSON.stringify(plan));
    expect(plan.plan.edits.edits).toHaveLength(3);
    for (const [name, source] of Object.entries(sources)) {
      const path = join(workspace.cwd, "src", name);
      const start = source.split("\n")[1].indexOf("source");
      expect(plan.plan.edits.edits).toContainEqual({
        file: path,
        newText: "origin",
        range: {
          start: { line: 1, character: start },
          end: { line: 1, character: start + "source".length },
        },
      });
      expect(readFileSync(path, "utf8")).toBe(source);
    }
  });

  it("reports a provider refusal for a standard library property", async () => {
    const file = join(workspace.cwd, "src", "builtin.ts");
    writeFileSync(file, 'export const size = "".length;\n');
    const anchor = { file, line: 1, character: 25 };
    const plan = await workspace.session.planRefactor(
      { operation: { rename_symbol: { target: { anchor }, newName: "count" } } },
      { deadline: Date.now() + 15_000 },
    );
    expect(plan).toMatchObject({
      kind: "unavailable",
      reason: expect.stringMatching(/standard.*library/i),
    });
  });

  it("keeps planning read-only and applies the precise import edits", async () => {
    const file = join(workspace.cwd, "src", "organize.ts");
    const original = [
      'import { helper } from "./contracts";',
      'import { ContractWidget } from "./contracts";',
      "export const organizedValue = helper();",
      "export const organizedWidget = new ContractWidget();",
      "",
    ].join("\n");
    writeFileSync(file, original);

    const plan = await workspace.session.planRefactor(
      { operation: { source_action: { file, kind: "source.organizeImports" } } },
      { deadline: Date.now() + 15_000 },
    );
    expect(plan.kind).toBe("completed");
    if (plan.kind !== "completed") throw new Error(`Planning returned ${plan.kind}.`);
    expect(plan.plan.edits.edits.length).toBeGreaterThan(0);
    expect(readFileSync(file, "utf8")).toBe(original);

    const applied = await workspace.session.applyRefactor({ planId: plan.plan.id });
    expect(applied.kind).toBe("completed");
    expect(readFileSync(file, "utf8")).toBe(
      [
        'import { ContractWidget, helper } from "./contracts";',
        "export const organizedValue = helper();",
        "export const organizedWidget = new ContractWidget();",
        "",
      ].join("\n"),
    );
  }, 20_000);
});
