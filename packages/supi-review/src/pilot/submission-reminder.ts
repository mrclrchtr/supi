import type { ReviewTaskResult } from "../types.ts";
import type { ReviewPilotCompletionRecord } from "./records.ts";

type Reminder = NonNullable<ReviewPilotCompletionRecord["submissionReminder"]>;

/** A second opinion runs one task. Never persist the direction or the submitted text. */
export function observeSecondOpinion() {
  let reviewerSessionStarted = false;
  let timing: Reminder | undefined;
  return {
    reviewerSessionStarted(timeoutMs?: number) {
      reviewerSessionStarted = true;
      if (timeoutMs !== undefined) timing = { timeoutMs, remainingMs: null };
    },
    reminderDelivered(elapsedMs: number) {
      if (timing) timing.remainingMs = Math.max(0, Math.round(timing.timeoutMs - elapsedMs));
    },
    snapshot(results: ReadonlyMap<string, ReviewTaskResult>) {
      if (!timing) return { reviewerSessionStarted };
      const result = results.values().next().value;
      const submissionReminder = { ...timing };
      if (result?.status === "completed") {
        submissionReminder.singleCharacterSummary = /^.$/su.test(result.summary.trim());
      }
      return { reviewerSessionStarted, submissionReminder };
    },
  };
}

/** Older completions have no timing. Reject impossible samples instead of treating them as misses. */
export function validReminder(value: unknown): boolean {
  if (value === undefined) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { timeoutMs, remainingMs, singleCharacterSummary } = value as Partial<Reminder>;
  return (
    typeof timeoutMs === "number" &&
    Number.isSafeInteger(timeoutMs) &&
    timeoutMs > 0 &&
    (remainingMs === null ||
      (typeof remainingMs === "number" &&
        Number.isSafeInteger(remainingMs) &&
        remainingMs >= 0 &&
        remainingMs <= timeoutMs)) &&
    (singleCharacterSummary === undefined || typeof singleCharacterSummary === "boolean")
  );
}
