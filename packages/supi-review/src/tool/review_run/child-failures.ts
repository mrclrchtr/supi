import type { AgentRunDiagnosticErrorRow } from "@mrclrchtr/supi-agent-runtime/api";
import {
  formatAgentRunDiagnostics,
  getAgentRunDiagnosticErrorRows,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { ChildFailureDiagnostics } from "../../types.ts";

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
