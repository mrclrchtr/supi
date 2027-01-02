import { Value } from "typebox/value";
import type { AcceptedLimitation } from "../../assessment.ts";
import type { ReviewFinding } from "../../types.ts";
import { sameFinding } from "./reconciliation.ts";
import { verificationSubmissionSchema } from "./schemas.ts";

/** Apply explicit evidence links once, both at submission and when replaying a stored round. */
export function reconcileLimitations(
  history: readonly AcceptedLimitation[] = [],
  links: unknown = [],
  findings: readonly ReviewFinding[],
  newlyAccepted: readonly AcceptedLimitation[] = [],
) {
  if (!Value.Check(verificationSubmissionSchema.properties.reopened, links)) {
    throw new Error("Invalid evidence for reopened limitations.");
  }
  const remaining = new Map(history.map((entry) => [entry.reference, entry]));
  for (const entry of links) {
    if (!remaining.delete(entry.reference) || !findings[entry.currentFinding - 1]) {
      throw new Error("Reopening requires a unique accepted reference and an existing finding.");
    }
  }
  const accepted = [...remaining.values(), ...newlyAccepted];
  assertLimitationsClosed(accepted, findings);
  return { accepted, reopened: links };
}

/** Check both submitted and final attributed evidence against limitations that remain closed. */
export function assertLimitationsClosed(
  accepted: readonly AcceptedLimitation[],
  findings: readonly ReviewFinding[],
) {
  for (const entry of accepted) {
    if (findings.some((finding) => sameFinding(entry.finding, finding))) {
      throw new Error("Reporting an accepted limitation requires new evidence.");
    }
  }
}
