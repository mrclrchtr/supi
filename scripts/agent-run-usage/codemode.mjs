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

function keyOf(node) {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined;
}

function arraySize(node) {
  return node && ts.isArrayLiteralExpression(node) && !node.elements.some(ts.isSpreadElement)
    ? node.elements.length
    : 0;
}

// A saved wrapper is data, never executable. Only recognize a single bash map, not
// arbitrary functions that happen to mention bash alongside other tools.
function bashWrapper(source) {
  if (!source?.includes("Promise.allSettled")) return false;
  const body = ts.createSourceFile("wrapper.js", source, ts.ScriptTarget.Latest, true);
  const calls = [];
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText().startsWith("tools."))
      calls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(body);
  if (calls.length !== 1 || calls[0].expression.getText() !== "tools.bash") return false;
  const map = ts.findAncestor(
    calls[0],
    (n) => ts.isCallExpression(n) && n.expression.getText().endsWith(".map"),
  );
  return !!map && map.parent.expression?.getText() === "Promise.allSettled";
}

function loadedKey(node) {
  if (!ts.isCallExpression(node) || node.expression.getText() !== "eval") return;
  const [load] = node.arguments;
  if (load && ts.isCallExpression(load) && load.expression.getText() === "load")
    return keyOf(load.arguments[0]);
}

/** Static batch evidence for one script. Keep the wrapper keys local to one session. */
export function batchEvidence(code, wrappers) {
  const source = ts.createSourceFile("call.js", code, ts.ScriptTarget.Latest, true);
  const groups = new Map();
  const batches = [];
  const reads = [];
  let bash = 0;
  let other = false;
  let saved = false;
  function remember([arg, value]) {
    const key = keyOf(arg);
    if (key === undefined) return;
    if (bashWrapper(keyOf(value))) wrappers.add(key);
    else wrappers.delete(key);
  }

  function inspect(call) {
    const name = call.expression.getText();
    const [arg] = call.arguments;
    if (name === "store") return remember(call.arguments);
    if (wrappers.has(loadedKey(call.expression))) {
      saved = true;
      bash += arraySize(arg);
      groups.set(call, arraySize(arg));
      return;
    }
    if (
      !ts.isPropertyAccessExpression(call.expression) ||
      call.expression.expression.getText() !== "tools"
    )
      return;
    inspectTool(call, name, arg);
  }

  function inspectTool(call, name, arg) {
    if (name === "tools.bash") {
      const count = commands(arg).length;
      bash += count;
      const group = ts.findAncestor(
        call,
        (n) =>
          ts.isCallExpression(n) &&
          ["Promise.allSettled", "Promise.all"].includes(n.expression.getText()),
      );
      if (group) groups.set(group, (groups.get(group) ?? 0) + count);
      return;
    }
    const field = (key) =>
      arg &&
      ts.isObjectLiteralExpression(arg) &&
      arg.properties.find((p) => p.name?.text === key)?.initializer;
    if (name === "tools.bash_batch") batches.push(arraySize(field("commands")));
    else other = true;
    if (name === "tools.read") reads.push(keyOf(field("path")));
  }
  function visit(node) {
    if (ts.isCallExpression(node)) inspect(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  const pure = !other && !batches.length && bash >= 2 && [...groups.values()].includes(bash);
  return { bash, batches, reads, saved, pure, other };
}
