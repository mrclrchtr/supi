/** Timeout policy shared by the slot editor and launch preflight. */
export const SLOT_TIMEOUT = { default: 600, min: 1, max: 3600 } as const;

/** Validate stored values without coercing JSON strings. */
export function validSlotTimeout(seconds: unknown): seconds is number {
  return (
    typeof seconds === "number" &&
    Number.isInteger(seconds) &&
    seconds >= SLOT_TIMEOUT.min &&
    seconds <= SLOT_TIMEOUT.max
  );
}

/** Treat absent or malformed nested settings as an empty record while editing. */
export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
