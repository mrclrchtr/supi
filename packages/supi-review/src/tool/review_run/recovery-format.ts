import type { SubmissionRecovery } from "../../types.ts";

/** Attribute pending selections separately: a timeout can win before the provider receives a request. */
export function recoverySummary(recovery: SubmissionRecovery): string {
  const guard = recovery.guardTrigger
    ? ` · guard: ${recovery.guardTrigger.replaceAll("_", " ")}`
    : "";
  const pending = recovery.pendingModelId ? ` · pending model: ${recovery.pendingModelId}` : "";
  return `${recovery.status}${guard}${pending}`;
}
