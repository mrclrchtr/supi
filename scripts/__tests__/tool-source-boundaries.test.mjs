// Guard direct literals only. Delegating to a result builder and passing transient
// progress to onUpdate are both valid in an execution binding.
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";

const packages = fileURLToPath(new URL("../../packages/", import.meta.url));

function returnedExpression(node) {
  if (ts.isArrowFunction(node)) return node.body;
  if (ts.isReturnStatement(node)) return node.expression;
}

function hasFields(expression, ...fields) {
  const value = ts.skipOuterExpressions(expression);
  return (
    ts.isObjectLiteralExpression(value) &&
    fields.every((field) => value.properties.some((property) => property.name?.text === field))
  );
}

function checkSource(file, text) {
  const violations = [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  function report(node, message) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.push(`${file}:${line + 1}: ${message}`);
  }
  function visit(node) {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.text === "namespace" &&
      hasFields(node.initializer, "name", "description")
    ) {
      report(node, "Use the shared tool namespace module");
    }
    const result = returnedExpression(node);
    if (result && file.endsWith("spec.ts") && hasFields(result, "content", "details")) {
      report(result, "Move final tool result assembly to result.ts");
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return violations;
}

it("detects both inline namespace and result literals", () => {
  const violations = checkSource(
    "spec.ts",
    `export const spec = {
    namespace: { name: "example", description: "Test" },
    execute() { return { content: [], details: undefined }; }
  };`,
  );
  expect(violations).toEqual([
    expect.stringContaining("namespace"),
    expect.stringContaining("result"),
  ]);
});

it("keeps final results out of tool specs and namespace literals out of specs and registrations", () => {
  const files = globSync("*/src/tool/**/{spec,register}.ts", { cwd: packages });
  expect(files.length).toBeGreaterThan(0);
  expect(
    files.flatMap((file) => checkSource(file, readFileSync(join(packages, file), "utf8"))),
  ).toEqual([]);
});
