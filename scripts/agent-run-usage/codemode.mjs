import ts from "typescript";

function literal(node) {
  if (node && ts.isStringLiteralLike(node))
    return { command: node.text, dynamic: false, unresolved: false };
  if (node && ts.isTemplateExpression(node)) {
    const tail = node.templateSpans.map((span) => `__dynamic__${span.literal.text}`).join("");
    return { command: node.head.text + tail, dynamic: true, unresolved: false };
  }
  return { command: null, dynamic: false, unresolved: true };
}

// A common batch is ["pnpm test", ...].map(async command => tools.bash({ command })).
function mappedCommands(identifier) {
  let callback = identifier.parent;
  while (callback && !ts.isFunctionLike(callback)) callback = callback.parent;
  if (!callback || callback.parameters[0]?.name.getText() !== identifier.text) return;
  const map = callback.parent;
  if (!ts.isCallExpression(map) || map.arguments[0] !== callback) return;
  const method = map.expression;
  if (!ts.isPropertyAccessExpression(method) || method.name.text !== "map") return;
  if (ts.isArrayLiteralExpression(method.expression))
    return method.expression.elements.map(literal);
}

function commands(argument) {
  if (!argument || !ts.isObjectLiteralExpression(argument)) return [literal()];
  const property = argument.properties.findLast((p) => p.name?.text === "command");
  const value =
    property && ts.isShorthandPropertyAssignment(property) ? property.name : property?.initializer;
  if (value && ts.isIdentifier(value)) return mappedCommands(value) ?? [literal()];
  return [literal(value)];
}

/** Inspect syntax only. Never execute saved code or read its imports. */
export function codemodeBashExecutions(code) {
  if (!code.includes("bash")) return [];
  const source = ts.createSourceFile("call.js", code, ts.ScriptTarget.Latest, true);
  const results = [];
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "bash" &&
      node.expression.expression.getText() === "tools"
    ) {
      results.push(...commands(node.arguments[0]));
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return results;
}
