/** A preflight refusal is not a reviewer's binding full_review_required outcome. */
export function unavailable(reason: string) {
  return { kind: "unavailable", reason } as const;
}

/** Shared with the TUI because Pi delivers thrown errors as text without structured details. */
export const VERIFICATION_UNAVAILABLE_PREFIX = "Fix Verification unavailable: ";
export const EMPTY_CORRECTION_REASON =
  "no code changes to verify. The previous verdict does not carry over to the amended commit.";
