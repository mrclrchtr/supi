import { wrapExtensionContext } from "@mrclrchtr/supi-core/context";
import type { PostReviewPolicy } from "../../config.ts";
import type { ReviewBatchDetails, ReviewReportReference } from "../../types.ts";

function findingCount(details: ReviewBatchDetails): number {
  return details.results.reduce(
    (total, result) => total + (result.status === "completed" ? result.findings.length : 0),
    0,
  );
}

function policyInstructions(policy: PostReviewPolicy): string[] {
  switch (policy) {
    case "ask":
      return [
        "Do not inspect or edit yet. Ask the user what to do, using ask_user when available and a plain question otherwise.",
        "Offer: Verify findings, Verify + fix confirmed findings, Fix all, Fix selected, Report only. If Fix selected is chosen, ask which findings in a follow-up selection.",
      ];
    case "verify":
      return [
        "Independently confirm or refute every finding against the reviewed target. Do not edit yet.",
        "Present the verification, then ask whether to fix all confirmed findings, fix selected confirmed findings, or report only.",
      ];
    case "verify-and-fix":
      return [
        "Run the applicability gate first: reject findings that are refuted by evidence, stale, duplicated, incompatible with other findings, or no longer applicable to the live checkout.",
        "Then perform full Finding Verification: independently confirm or refute every remaining finding against the reviewed target and the live checkout, and fix only the findings that are confirmed and still apply.",
      ];
    case "fix":
      return [
        "Run the light applicability gate first: reject findings that are refuted by evidence, stale, duplicated, incompatible with other findings, or no longer applicable to the live checkout.",
        "Then fix every remaining finding, including non-blocking and low-confidence findings. The light gate suffices; full independent verification is not required.",
      ];
    case "report":
      return [
        "Report the review result and stop. Do not verify findings, edit code, or ask a post-review question.",
      ];
  }
}

function feedbackLines(policy: PostReviewPolicy, executionId: string): string[] {
  const timing =
    policy === "ask"
      ? "After the user chooses a verify or fix action, record Finding Assessments with one combined review_feedback call, normally before fixes; report-only stays terminal."
      : "After your normal post-review decisions, record Finding Assessments with one combined review_feedback call, normally before fixes.";
  const verification =
    policy === "fix"
      ? "The light applicability check is not full Finding Verification, so leave correctness unverified unless you checked it."
      : "Leave correctness unverified when you did not check it.";
  return [
    timing,
    `Pass executionId ${JSON.stringify(executionId)} and assess only current findings from completed tasks, using their [taskId#position] references in the report; never use predecessor reconciliation F# references. Keep correctness against the reviewed target separate from current relevance to the live checkout. ${verification}`,
    "Do not inspect, verify, or hunt for duplicates only to record feedback. Do not open a separate feedback-only turn. Feedback is not authorization to fix, respect a direct user disposition, and missing or failed feedback must not block edits or landing.",
  ];
}

/** Options that refine the model-facing post-review protocol. */
export interface ReviewInstructionOptions {
  /** Whether the containing session branch owns the measured Review; defaults to available. */
  readonly feedbackAvailable?: boolean;
}

/**
 * Build the model-facing containing-Agent protocol for a review that returned findings. A measured,
 * complete Review additionally requests one combined Finding Assessment submission, except under
 * the report-only policy or when the owning branch cannot accept feedback.
 */
export function buildPostReviewInstruction(
  policy: PostReviewPolicy,
  details: ReviewBatchDetails,
  output: ReviewReportReference,
  options: ReviewInstructionOptions = {},
): string | undefined {
  const findings = findingCount(details);
  if (findings === 0 && !details.secondOpinion) return undefined;

  const lines = [
    `The completed review reported ${findings} finding${findings === 1 ? "" : "s"}. The configured Post-Review Policy is \`${policy}\`.`,
    "A direct user instruction specifically about what to do with this review's findings overrides the configured default. Generic authorization to edit code and your own prior plan do not.",
  ];
  if (output.truncated) {
    lines.push(
      output.fullOutputPath
        ? `Before responding, read the rest of the report with read ${JSON.stringify({ path: output.fullOutputPath, offset: output.nextOffset })} and continue until its end.`
        : "The report was cut and its rest could not be saved; findings may be missing. Say so in your response.",
    );
  }
  if (details.results.some((result) => result.status !== "completed")) {
    lines.push(
      "Some Review Tasks did not complete. Act on available findings from completed tasks and report the incomplete tasks.",
    );
  }
  if (details.secondOpinion) {
    lines[0] =
      "Optional second opinion only. This does not change the primary review policy or interrupt ongoing work.";
    lines.push(
      "Report separately. Verify and deduplicate any findings before acting; this report alone does not authorize edits.",
    );
    return wrapExtensionContext("supi-review", lines.join("\n"), { kind: "second-opinion" });
  }
  const executionId = details.executionId;
  lines.push(
    ...policyInstructions(policy),
    ...(executionId && policy !== "report" && options.feedbackAvailable !== false
      ? feedbackLines(policy, executionId)
      : []),
    "Whenever this flow results in fixes, the applicability gate comes first: fix only findings that are current, non-duplicate, compatible with other findings, and actionable against the live checkout.",
    "After non-trivial edits, run an existing targeted check when available; report what ran or why it was skipped.",
  );
  if (
    details.results.some(
      (result) =>
        result.status === "completed" &&
        ((result.reconciliation?.length ?? 0) > 0 || (result.obligations?.length ?? 0) > 0),
    )
  ) {
    lines.push(
      "Predecessor reconciliation entries are historical, not additional current findings; do not count them as current findings and do not fix them automatically.",
    );
  }
  return wrapExtensionContext("supi-review", lines.join("\n"), {
    kind: "post-review-policy",
    policy,
  });
}

/** Append the configured protocol to an agent-facing review tool result. */
export function withPostReviewInstruction(
  text: string,
  policy: PostReviewPolicy,
  details: ReviewBatchDetails,
  input: {
    readonly output: ReviewReportReference;
    readonly feedbackAvailable?: boolean;
  },
): string {
  const instruction = buildPostReviewInstruction(policy, details, input.output, {
    ...(input.feedbackAvailable === undefined
      ? {}
      : { feedbackAvailable: input.feedbackAvailable }),
  });
  return instruction ? `${text}\n\n${instruction}` : text;
}
