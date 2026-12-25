import type {
  ProcessCrashRecoveryEntry,
  ProcessCrashRecoveryReport,
  StartupRetryEntry,
  StartupRetryReport,
} from "@mrclrchtr/supi-lsp/api";
import type { SemanticHealthState } from "../../session/health-types.ts";
import type { SourceTrackingReport } from "../../substrate/lsp/source-tracking.ts";

/** Report whether a file health result is waiting for semantic readiness. */
export function isFileReadinessPending(
  attempt: { operationScope?: string; fileReadiness?: string } | null | undefined,
  semanticState: SemanticHealthState | null | undefined,
): boolean {
  if (attempt?.operationScope !== undefined) {
    return (
      attempt.operationScope === "file-runtime" &&
      (attempt.fileReadiness === "pending" ||
        (attempt.fileReadiness === undefined && semanticState?.kind === "pending"))
    );
  }
  return semanticState?.kind === "pending";
}

/** Format the outcome of stale-diagnostic client restarts. */
export function formatStaleDiagnosticRestarts(restartedClients: number): string {
  return `stale diagnostic restarts: ${restartedClients} client${plural(restartedClients)} restarted`;
}

/** Format process-crash counts for the compact health view. */
export function formatCompactProcessCrashRecovery(
  report: ProcessCrashRecoveryReport | null | undefined,
): string | null {
  if (
    !report ||
    (report.recoveredRoutes === 0 &&
      report.skippedRoutes === 0 &&
      report.failedRoutes === 0 &&
      report.exhaustedRoutes === 0)
  ) {
    return null;
  }
  return `process-crash recovery: ${report.recoveredRoutes} route${plural(report.recoveredRoutes)} recovered (${report.skippedRoutes} skipped, ${report.failedRoutes} failed, ${report.exhaustedRoutes} exhausted)`;
}

/** Format process-crash counts and bounded route entries for detailed health output. */
export function formatProcessCrashRecovery(
  report: ProcessCrashRecoveryReport | null | undefined,
): string | null {
  const summary = formatCompactProcessCrashRecovery(report);
  if (!summary || !report) return summary;
  const entries = report.entries.map(formatProcessCrashRecoveryEntry);
  const omitted =
    report.omittedEntries > 0
      ? `${report.omittedEntries} more route${plural(report.omittedEntries)}`
      : null;
  const details = [...entries, omitted]
    .filter((value): value is string => value !== null)
    .join("; ");
  return details ? `${summary}; ${details}` : summary;
}

function formatProcessCrashRecoveryEntry(entry: ProcessCrashRecoveryEntry): string {
  const outcome = entry.outcome.replaceAll("-", " ");
  const action = entry.nextAction ? `; next: ${entry.nextAction.replaceAll("-", " ")}` : "";
  const failure = entry.failureMessage ? `; ${entry.failureMessage}` : "";
  return `${entry.name} @ ${entry.root}: ${outcome}${action}${failure}`;
}

/** Format initial-start retry counts for the compact health view. */
export function formatCompactStartupRetry(
  report: StartupRetryReport | null | undefined,
): string | null {
  if (!report || (report.recoveredRoutes === 0 && report.failedRoutes === 0)) return null;
  return `startup retry: ${report.recoveredRoutes} route${plural(report.recoveredRoutes)} recovered (${report.failedRoutes} failed)`;
}

/** Format initial-start retry counts and bounded route entries. */
export function formatStartupRetry(report: StartupRetryReport | null | undefined): string | null {
  const summary = formatCompactStartupRetry(report);
  if (!summary || !report) return summary;
  const entries = report.entries.map(formatStartupRetryEntry);
  const omitted =
    report.omittedEntries > 0
      ? `${report.omittedEntries} more route${plural(report.omittedEntries)}`
      : null;
  const details = [...entries, omitted]
    .filter((value): value is string => value !== null)
    .join("; ");
  return details ? `${summary}; ${details}` : summary;
}

function formatStartupRetryEntry(entry: StartupRetryEntry): string {
  const outcome = entry.outcome.replaceAll("-", " ");
  const action = entry.nextAction ? `; next: ${entry.nextAction.replaceAll("-", " ")}` : "";
  const failure = entry.failureMessage ? `; ${entry.failureMessage}` : "";
  return `${entry.name} @ ${entry.root}: ${outcome}${action}${failure}`;
}

/** Format source discovery and bounded tracking counts separately from diagnostics. */
export function formatSourceTracking(
  report: SourceTrackingReport | null | undefined,
  options: { includeInventoryWarning: boolean },
): string | null {
  const details = formatSourceTrackingDetails(report);
  if (!details) return null;
  const warning =
    options.includeInventoryWarning && report?.initialInventoryUnavailable
      ? `. ${INITIAL_INVENTORY_WARNING}`
      : "";
  return `source discovery: ${details}${warning}`;
}

/** Applies to the current broad check, never to a retained refresh on a file check. */
export const INITIAL_INVENTORY_WARNING =
  "Initial inventory unavailable: files added early in the session may be missed. Check changed files individually when diagnostics are available.";

/** Format source tracking counts without a label for a standalone heading. */
export function formatSourceTrackingDetails(
  report: SourceTrackingReport | null | undefined,
): string | null {
  if (!report) return null;
  const inventory =
    report.status === "complete" ? "complete" : `limited (${report.reason ?? "unknown reason"})`;
  return `${inventory}; ${report.observedFileCount} source files observed, ${report.discovered.length} discovered, ${report.tracked.length} tracked, ${report.skipped.length} skipped, ${report.unavailable.length} unavailable, ${report.deferred} deferred`;
}

/** Format the age of a retained refresh attempt for a status line. */
export function formatRefreshElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1_000));
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.round(seconds / 60)}m ago`;
}

function plural(count: number): string {
  return count === 1 ? "" : "s";
}
