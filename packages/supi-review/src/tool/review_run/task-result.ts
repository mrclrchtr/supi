import { createUnobservedAgentRunDiagnostics } from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewReconciliationContext } from "../../reconciliation-types.ts";
import type { ReviewTask, ReviewTaskResult } from "../../types.ts";
import type { runReviewer } from "./runner.ts";
import { normalizeReviewSubmission } from "./submission.ts";

/** Attach predecessor reconciliation to a Reviewer Invocation only for follow-ups. */
export function reconciliationInput(reconciliation: ReviewReconciliationContext | undefined) {
  return reconciliation ? { reconciliation } : {};
}

function failureDetails(
  result: Extract<Awaited<ReturnType<typeof runReviewer>>, { kind: "failed" }>,
) {
  return {
    failureCode: result.failureCode,
    ...(result.diagnostics ? { diagnostics: result.diagnostics } : {}),
    ...(result.failureReason ? { failureReason: result.failureReason } : {}),
  };
}

/** Normalize one Reviewer Run outcome into its parent-facing Review Task result. */
export function toTaskResult(
  task: ReviewTask,
  packetHash: string,
  result: Awaited<ReturnType<typeof runReviewer>>,
  reconciliation?: ReviewReconciliationContext,
): ReviewTaskResult {
  const identity = {
    taskId: task.id,
    mode: task.mode,
    packetHash,
    modelId: result.modelId,
    requestedThinkingLevel: result.requestedThinkingLevel,
    effectiveThinkingLevel: result.effectiveThinkingLevel,
    ...(result.usage ? { usage: result.usage } : {}),
    ...(result.capabilityWarnings ? { capabilityWarnings: result.capabilityWarnings } : {}),
    ...(result.submissionRecovery ? { submissionRecovery: result.submissionRecovery } : {}),
    ...(result.audit ? { audit: result.audit } : {}),
  };
  if (result.kind === "success") {
    const normalized = normalizeReviewSubmission(
      result.value as Parameters<typeof normalizeReviewSubmission>[0],
      reconciliation ? { reconciliation } : {},
    );
    return {
      status: "completed",
      ...identity,
      verdict: normalized.verdict,
      findingCounts: normalized.findingCounts,
      summary: normalized.summary,
      findings: normalized.findings,
      criteriaCoverage: normalized.criteriaCoverage,
      ...(normalized.reconciliation ? { reconciliation: normalized.reconciliation } : {}),
      ...(normalized.obligations ? { obligations: normalized.obligations } : {}),
    };
  }
  if (result.kind === "failed") {
    return { status: "failed", ...identity, ...failureDetails(result) };
  }
  if (result.kind === "canceled") {
    return { status: "canceled", ...identity, diagnostics: result.diagnostics };
  }
  return {
    status: "timeout",
    ...identity,
    timeoutMs: result.timeoutMs,
    diagnostics: result.diagnostics,
  };
}

/** Build a failed Review Task result when the Reviewer runner throws unexpectedly. */
export function unexpectedTaskResult(input: {
  task: ReviewTask;
  packetHash: string;
  modelId: string;
  requestedThinkingLevel: ReviewTaskResult["requestedThinkingLevel"];
  effectiveThinkingLevel: ReviewTaskResult["effectiveThinkingLevel"];
}): ReviewTaskResult {
  return {
    status: "failed",
    taskId: input.task.id,
    mode: input.task.mode,
    packetHash: input.packetHash,
    modelId: input.modelId,
    requestedThinkingLevel: input.requestedThinkingLevel,
    effectiveThinkingLevel: input.effectiveThinkingLevel,
    failureCode: "unexpected-runner-failure",
    diagnostics: createUnobservedAgentRunDiagnostics(),
  };
}
