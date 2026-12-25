import { type Tool, validateToolArguments } from "@earendil-works/pi-ai";
import { convertResponsesTools } from "@earendil-works/pi-ai/api/openai-responses-shared";
import { Value } from "typebox/value";
import { expect } from "vitest";

/** Check the provider-facing shape before Pi can coerce or drop optional values. */
export function submissionArguments(tool: Tool, strict: boolean, args: Record<string, unknown>) {
  const [wire] = convertResponsesTools([tool], { supportsStrictMode: strict });
  if (wire?.type !== "function" || !wire.parameters) throw new Error("Missing function schema");
  if (strict) expect(wire.strict).toBe(true);
  else {
    expect(wire.strict).toBeUndefined();
    expect(wire.parameters).toEqual(tool.parameters);
  }
  expect(Value.Check(wire.parameters, args)).toBe(true);
  return validateToolArguments(tool, {
    type: "toolCall",
    name: tool.name,
    id: "submit",
    arguments: JSON.parse(JSON.stringify(args)),
  });
}
