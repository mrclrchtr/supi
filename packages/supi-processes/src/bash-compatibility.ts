import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";

function fieldType(schema: object | undefined, name: string) {
  const fields = schema && "properties" in schema ? schema.properties : undefined;
  if (!fields || typeof fields !== "object") return;
  const field: unknown = Reflect.get(fields, name);
  return field && typeof field === "object" && "type" in field ? field.type : undefined;
}

/** Require the session Bash input and outcome fields used by managed commands. */
export function hasCompatibleBash(ctx: ExtensionToolContext) {
  const bash = ctx.tools.find((tool) => tool.name === "bash");
  const code = fieldType(bash?.outputSchema, "exit_code");
  return (
    fieldType(bash?.parameters, "command") === "string" &&
    fieldType(bash?.parameters, "timeout") === "number" &&
    fieldType(bash?.outputSchema, "output") === "string" &&
    (code === "number" || code === "integer")
  );
}
