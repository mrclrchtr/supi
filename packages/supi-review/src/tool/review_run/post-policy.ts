import { wrapExtensionContext } from "@mrclrchtr/supi-core/context";
import type { PostReviewPolicy } from "../../config.ts";
import type { ReviewBatchDetails, ReviewReportReference } from "../../types.ts";

function findingCount(details: ReviewBatchDetails): number {
  return details.results.reduce(
    (total, result) => total + (result.status === "completed" ? result.findings.length : 0),
    0,
  );
}

function policyInstructions(
  policy: PostReviewPolicy,
  secondOpinion: boolean,
  feedback: boolean,
): string[] {
  switch (policy) {
    case "ask":
      if (secondOpinion)
        return ["Ask the user what to do with the verified findings before editing."];
      return [
        "Do not inspect or edit yet. Ask the user what to do, using ask_user when available and a plain question otherwise.",
        "Offer: Verify findings, Verify + fix confirmed findings, Fix all, Fix selected, Report only. If Fix selected is chosen, ask which findings in a follow-up selection.",
      ];
    case "verify":
      if (secondOpinion)
        return [
          "Present the verification and ask whether to fix confirmed findings. Do not edit yet.",
        ];
      return [
        "Independently confirm or refute every finding against the reviewed target. Do not edit yet.",
        "Present the verification, then ask whether to fix all confirmed findings, fix selected confirmed findings, or report only.",
      ];
    case "verify-and-fix":
      if (secondOpinion) return ["Fix independently confirmed findings when sensible."];
      return [
        "Run the applicability gate first: reject findings that are refuted by evidence, stale, duplicated, incompatible with other findings, or no longer applicable to the live checkout.",
        "Then perform full Finding Verification: independently confirm or refute every remaining finding against the reviewed target and the live checkout, and fix only the findings that are confirmed and still apply.",
      ];
    case "fix":
      if (secondOpinion)
        return ["Fix all independently confirmed findings, including non-blockers."];
      return [
        "Run the light applicability gate first: reject findings that are refuted by evidence, stale, duplicated, incompatible with other findings, or no longer applicable to the live checkout.",
        "Then fix every remaining finding, including non-blocking and low-confidence findings. The light gate suffices; full independent verification is not required.",
      ];
    case "report":
      if (secondOpinion)
        return ["Report the verification without editing or asking a follow-up question."];
      if (feedback)
        return [
          "Report the review result. Do not verify findings, edit code, or ask a post-review question.",
        ];
      return [
        "Report the review result and stop. Do not verify findings, edit code, or ask a post-review question.",
      ];
  }
}

function feedbackLines(
  policy: PostReviewPolicy,
  executionId: string | undefined,
  secondOpinion: boolean,
  scope: string,
): string[] {
  if (!executionId) return [];
  const timing =
    policy === "ask" ? "After the user's choice and any required verification, make" : "Make";
  const terminal =
    policy === "report" && !secondOpinion
      ? " Record unverified correctness and unknown relevance without inspection, then stop."
      : "";
  return [
    `${timing} one combined review_feedback call for executionId ${JSON.stringify(executionId)} covering ${scope}, never predecessor F# references. Do not wait for or combine other Reviews.${terminal}`,
    "Record normal decisions, preferably before fixes. Separate correctness against frozen Target Evidence from current relevance. Use uncertain if inconclusive, unverified if unchecked and unknown for unclear relevance. Later corrections are allowed.",
    "Do not investigate solely for feedback. Missing or failed feedback never blocks edits or landing.",
  ];
}

function assessmentInstructions(
  details: ReviewBatchDetails,
  policy: PostReviewPolicy,
  executionId: string | undefined,
  findings: number,
) {
  const secondOpinion = details.secondOpinion === true;
  const lines: string[] = [];
  const pending = details.results.flatMap((task) =>
    task.status !== "completed"
      ? []
      : task.findings.flatMap((_, position) =>
          task.reusedAssessments?.some((item) => item.findingPosition === position)
            ? []
            : [`[${task.taskId}#${position}]`],
        ),
  );
  const reused = pending.length < findings;
  if (reused)
    lines.push(
      "Previously assessed advisories remain open. Skip reading, verifying and submitting them again unless new evidence or uncertainty arises. Prior relevance is historical; check the live checkout before acting. The following instructions apply only to remaining findings.",
    );
  if (!pending.length && reused)
    lines.push("No new assessments or feedback required. Report the open advisories.");
  lines.push(
    ...(pending.length ? policyInstructions(policy, secondOpinion, !!executionId) : []),
    ...feedbackLines(
      policy,
      pending.length ? executionId : undefined,
      secondOpinion,
      reused
        ? `only ${pending.join(", ")}`
        : "every current [taskId#position] finding across all completed tasks in this Review",
    ),
  );
  return lines;
}

/** Options that refine the model-facing post-review protocol. */
export interface ReviewInstructionOptions {
  /** Whether the containing session branch owns the measured Review; defaults to available. */
  readonly feedbackAvailable?: boolean;
}

/**
 * Build the model-facing containing-Agent protocol for a review that returned findings. A measured,
 * complete Review can request one combined Finding Assessment submission on its owning branch.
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
  if (output.overviewTruncated) {
    lines.push("The index is incomplete. Read the full report before acting on the review.");
  } else if (output.compact) {
    lines.push(
      "Use the indexed read ranges for details before assessing findings. Nearby entries are not necessarily duplicates.",
    );
  } else if (output.truncated) {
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
  if (details.secondOpinion && findings === 0) {
    lines[0] =
      "Optional second opinion only. This does not change the primary review policy or interrupt ongoing work.";
    lines.push(
      "Report separately. Verify and deduplicate any findings before acting; this report alone does not authorize edits.",
    );
    return wrapExtensionContext("supi-review", lines.join("\n"), { kind: "second-opinion" });
  }
  const executionId = options.feedbackAvailable === false ? undefined : details.executionId;
  const secondOpinion = details.secondOpinion === true;
  if (secondOpinion) {
    lines.push(
      "Report this second opinion separately without changing the primary verdict. A verdict alone never authorizes edits.",
      "Independently verify every finding against frozen Target Evidence, including duplicates and already-fixed issues. Use uncertain for inconclusive evidence and unverified if not checked.",
      "Separately check current relevance in the live checkout. Never reapply a fix. Only fix independently confirmed issues.",
    );
  }
  lines.push(
    ...assessmentInstructions(details, policy, executionId, findings),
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
    kind: details.secondOpinion ? "second-opinion" : "post-review-policy",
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
