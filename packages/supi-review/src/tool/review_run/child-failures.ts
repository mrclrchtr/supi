import {
  type AgentRunDiagnosticErrorRow,
  type AgentRunSessionView,
  formatAgentRunDiagnostics,
  getAgentRunDiagnosticErrorRows,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { ChildFailureDiagnostics, ChildRunOutcome, ReviewerSubmission } from "../../types.ts";
import type { ReviewRecoveryTerminalState } from "./child-tools.ts";
import { MISSING_TARGET_EVIDENCE_FAILURE_REASON } from "./inspection.ts";

/** Map only terminal provider errors to fixed advice; never retain the provider's text. */
export function providerFailureReason(session: AgentRunSessionView): string | undefined {
  const last = session.messages.at(-1);
  if (
    last?.role !== "assistant" ||
    last.stopReason !== "error" ||
    typeof last.errorMessage !== "string"
  )
    return undefined;
  if (/\bmodel[ _-]?deprecated\b/i.test(last.errorMessage))
    return "The provider retired the reviewer model (ModelDeprecated). Choose another model.";
  if (/\bmodel[ _-]?not[ _-]?found\b/i.test(last.errorMessage))
    return "Provider reported model not found. Check the model ID and provider access.";
  if (/\bmodel[ _-]?access[ _-]?denied\b/i.test(last.errorMessage))
    return "Model access denied. Check provider permissions or choose another model.";
  return undefined;
}

/** Prefer a specific provider failure over a missing evidence explanation. */
export function withFailureReason(
  outcome: ChildRunOutcome<ReviewerSubmission>,
  terminal: ReviewRecoveryTerminalState,
  providerReason: string | undefined,
): ChildRunOutcome<ReviewerSubmission> {
  if (
    outcome.kind !== "failed" ||
    outcome.failureCode === "session-creation-failed" ||
    outcome.failureCode === "prompt-rejected"
  )
    return outcome;
  if (providerReason && outcome.diagnostics.lastAssistantStopReason === "error") {
    return { ...outcome, failureReason: providerReason };
  }
  if (terminal.evidencePhase !== "rejected" || outcome.failureCode !== "missing-structured-output")
    return outcome;
  return { ...outcome, failureReason: MISSING_TARGET_EVIDENCE_FAILURE_REASON };
}

/** Runtime diagnostic row retained under review's existing helper name. */
export type ChildDiagnosticErrorRow = AgentRunDiagnosticErrorRow;

/** Return bounded provider error rows shared by review text and TUI output. */
export function getChildDiagnosticErrorRows(
  diagnostics: ChildFailureDiagnostics,
): ChildDiagnosticErrorRow[] {
  return getAgentRunDiagnosticErrorRows(diagnostics);
}

/** Format runtime-owned diagnostics with review-compatible lifecycle labels. */
export function formatChildFailureDiagnostics(diagnostics: ChildFailureDiagnostics): string[] {
  return formatAgentRunDiagnostics(diagnostics).map((line) =>
    line.replace("Agent Run Lifecycle Trace", "Child Lifecycle Trace"),
  );
}
