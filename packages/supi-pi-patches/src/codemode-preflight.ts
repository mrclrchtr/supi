import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Expression, type MemberExpression, type Pattern, parse } from "acorn";
import { sourceHint } from "./codemode-recovery.ts";

function staticKey(member: MemberExpression) {
  if (!member.computed && member.property.type === "Identifier") return member.property.name;
  if (
    member.computed &&
    member.property.type === "Literal" &&
    typeof member.property.value === "string"
  )
    return member.property.value;
  return undefined;
}

function inspect(calls: string[], expression: Expression | null | undefined) {
  const call = expression?.type === "AwaitExpression" ? expression.argument : expression;
  if (call?.type !== "CallExpression") return;
  const member = call.callee;
  if (
    member.type === "Identifier" &&
    member.name === "text" &&
    call.arguments[0]?.type === "AwaitExpression"
  ) {
    inspect(calls, call.arguments[0]);
    return;
  }
  if (member.type !== "MemberExpression" || member.object.type !== "Identifier") return;
  const key = staticKey(member);
  if (key === undefined) return;
  if (member.object.name === "tools") {
    calls.push(key);
    return;
  }
  const batch = call.arguments[0];
  if (
    member.object.name !== "Promise" ||
    (key !== "all" && key !== "allSettled") ||
    batch?.type !== "ArrayExpression"
  )
    return;
  // Array elements run eagerly. Never follow callbacks, spreads or guarded branches.
  for (const item of batch.elements) {
    if (item?.type !== "SpreadElement") inspect(calls, item);
  }
}

function simpleBinding(id: Pattern) {
  const bindings = id.type === "ArrayPattern" ? id.elements : [id];
  return bindings.every(
    (item) => item === null || (item.type === "Identifier" && item.name !== "tools"),
  );
}

function canRedirect(expression: Expression) {
  return (
    expression.type === "AssignmentExpression" ||
    (expression.type === "CallExpression" &&
      expression.callee.type === "Identifier" &&
      ["exit", "eval"].includes(expression.callee.name))
  );
}

/** Only inspect straight-line scripts. Skip possible shadowing, guards and unknown syntax
 * rather than predicting JavaScript control flow or rewriting a script. */
function directCalls(code: string) {
  const calls: string[] = [];
  const { body } = parse(code, {
    ecmaVersion: "latest",
    allowAwaitOutsideFunction: true,
    allowReturnOutsideFunction: true,
  });
  for (const statement of body) {
    switch (statement.type) {
      case "VariableDeclaration":
        for (const { id, init } of statement.declarations) {
          if (!simpleBinding(id)) return [];
          inspect(calls, init);
        }
        break;
      case "ExpressionStatement":
        if (canRedirect(statement.expression)) return [];
        inspect(calls, statement.expression);
        break;
      case "ReturnStatement":
        inspect(calls, statement.argument);
        return calls;
      case "EmptyStatement":
        break;
      default:
        return [];
    }
  }
  return calls;
}

// Pi accepts unique case/punctuation aliases. Ambiguity is Pi's to diagnose.
const comparable = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Mirror Pi’s callable exposures, not just the tools declared to the parent model. */
export function registerCodemodePreflight(pi: ExtensionAPI) {
  pi.on("tool_call", (event) => {
    if (event.toolName !== "codemode" || typeof event.input.code !== "string") return;
    let names: string[];
    try {
      // Pi waits for named MCP servers after this hook, before building the sandbox.
      names = directCalls(event.input.code).filter((name) => !name.startsWith("mcp__"));
    } catch {
      return;
    }
    if (!names.length) return;
    const tools = pi.getAllTools();
    const active = new Set(pi.getActiveTools());
    for (const name of names) {
      const matches = tools.filter((tool) => comparable(tool.name) === comparable(name));
      if (
        matches.some(
          (tool) =>
            tool.name !== "codemode" &&
            (tool.exposure === "codemode" ||
              tool.exposure === "deferred" ||
              (tool.exposure === "direct" && active.has(tool.name))),
        )
      )
        continue;
      const parent = matches.find(
        (tool) => tool.name === name && tool.exposure === "model-only" && active.has(name),
      );
      const hint = parent
        ? "Call it directly outside Codemode."
        : `Check await api(${JSON.stringify(name)}) or test ${JSON.stringify(name)} in tools.`;
      return {
        block: true,
        reason: `Codemode preflight: ${JSON.stringify(name)} is unavailable. ${hint} No calls ran. Recover source with ${sourceHint(event.toolCallId)}.`,
      };
    }
  });
}
