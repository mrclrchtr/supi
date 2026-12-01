import { type TSchema, Type } from "typebox";

/**
 * Build a provider-facing model enum from one immutable agent catalogue.
 *
 * `guidance` is the agent's own advice for choosing a model; it replaces the generic description.
 */
export function buildModelCatalogueEnum(catalogue: readonly string[], guidance?: string): TSchema {
  if (catalogue.length === 0) {
    throw new Error("Cannot build a model enum from an empty Consulting Agent catalogue.");
  }
  return Type.Enum([...catalogue] as [string, ...string[]], {
    type: "string",
    description: guidance ?? "Model available in the current Consulting Agent catalogue.",
  });
}

/** Check a model ID against the same discovered catalogue used by the schema. */
export function isAvailableModel(value: unknown, catalogue: readonly string[]): value is string {
  return typeof value === "string" && catalogue.includes(value);
}
