/** Markdown renderer for code_health results. */
import type { CapabilityWarningReport } from "../../analysis/capability/capability-warnings.ts";
import {
  formatProjectServerCompiler,
  formatProjectServerOperationSupport,
  formatProjectServerRoot,
  formatProjectServerRouteSummary,
  formatProjectServerStatusReason,
} from "../../analysis/health/server-status.ts";
import { classifyDiagnosticCoverage } from "../../diagnostics/coverage.ts";
import { makeRelative, renderFileScopeStatus } from "./file-scope-markdown.ts";
import {
  DIAGNOSTIC_NEXT_ACTION,
  isPassiveTrackedSnapshot,
  PASSIVE_SNAPSHOT_NOTE,
} from "./guidance.ts";
import {
  formatProcessCrashRecovery,
  formatRefreshElapsed,
  formatSourceTracking,
  formatSourceTrackingDetails,
  formatStaleDiagnosticRestarts as formatStaleDiagnosticRestartsText,
  formatStartupRetry,
  INITIAL_INVENTORY_WARNING,
  isFileReadinessPending,
} from "./refresh-outcome.ts";
import type {
  HealthData,
  HealthDiagnosticScope,
  HealthRefreshAttempt,
  HealthResultAssembly,
  HealthSection,
} from "./result.ts";
import { formatSemanticHealthState } from "./semantic-state.ts";

export function renderHealthResult(result: HealthResultAssembly, cwd: string): string {
  const data = result.data;
  const lines: string[] = ["## Code Health", ""];
  const hasSection = (key: HealthSection): boolean =>
    result.assembled.sections.some((section) => section.key === `health.${key}`);
  const hasDiagnostics = hasSection("diagnostics");
  const semanticRequested = hasDiagnostics || hasSection("servers");

  renderStatusLine(lines, data, semanticRequested);
  if (data.diagnostics.initialInventoryUnavailable) {
    lines.push(`**Warning**: ${INITIAL_INVENTORY_WARNING}`, "");
  }
  renderRefreshStatus(lines, data, hasDiagnostics, cwd);
  if (hasDiagnostics) renderDiagnosticsSection(lines, data, cwd);
  if (semanticRequested) renderCapabilityWarningsSection(lines, result.details.capabilityWarnings);
  if (hasSection("servers")) {
    renderServersSection(lines, data, sectionStatus(result, "servers"), cwd);
  }
  return lines.join("\n");
}

function renderRefreshStatus(
  lines: string[],
  data: HealthData,
  hasDiagnostics: boolean,
  cwd: string,
): void {
  if (!hasDiagnostics && data.refresh.kind !== "completed" && data.refresh.kind !== "failed") {
    return;
  }
  if (data.refresh.kind === "completed") {
    renderCompletedRefreshStatus(lines, data);
    return;
  }
  if (data.refresh.kind === "failed") {
    renderFailedRefreshStatus(lines, data.refresh);
    return;
  }
  if (data.refresh.kind === "not-attempted") {
    lines.push(`**Diagnostic refresh attempt**: not started — ${data.refresh.reason}`);
    if (data.refresh.lastAttempt) renderLastAttempt(lines, data.refresh.lastAttempt, cwd);
    lines.push("");
    return;
  }
  if (data.refresh.lastAttempt) {
    renderRetainedAttempt(lines, data.refresh.lastAttempt, cwd);
  } else {
    lines.push("Refresh: not requested (`refresh: true` to attempt).");
  }
  lines.push("");
}

function renderCompletedRefreshStatus(lines: string[], data: HealthData): void {
  if (data.refresh.kind !== "completed") return;
  const fileReadinessPending = isFileReadinessPending(data.refresh, data.semanticState);
  lines.push(
    `**${refreshAttemptLabel(data.refresh)}**: ${asSentence(completedRefreshText(data.refresh, fileReadinessPending, false))}`,
  );
  renderSourceTracking(lines, data.refresh);
  lines.push(`**Stale assessment**: ${asSentence(staleAssessmentText(data.refresh))}`);
  lines.push("");
}

function renderFailedRefreshStatus(
  lines: string[],
  attempt: Extract<HealthRefreshAttempt, { kind: "failed" }>,
): void {
  const outcome = failedRefreshText(attempt, false);
  lines.push(`**${refreshAttemptLabel(attempt)}**: ${asSentence(outcome)}`);
  renderSourceTracking(lines, attempt);
  lines.push("");
}

function completedRefreshText(
  attempt: Extract<HealthRefreshAttempt, { kind: "completed" }>,
  fileReadinessPending = attempt.fileReadiness === "pending",
  includeSourceTracking = true,
): string {
  const processCrashRecovery = formatProcessCrashRecovery(attempt.processCrashRecovery);
  const startupRetry = formatStartupRetry(attempt.startupRetry);
  const noOp =
    !fileReadinessPending &&
    attempt.attemptedActiveClients === 0 &&
    attempt.restartedClients === 0 &&
    processCrashRecovery === null &&
    startupRetry === null;
  const base = fileReadinessPending
    ? "readiness pending — LSP may still be warming; retry shortly"
    : noOp
      ? "completed no-op — no active clients were targeted"
      : `completed — ${attempt.attemptedActiveClients} active client${plural(attempt.attemptedActiveClients)} targeted`;
  const staleRestart = noOp ? null : formatStaleDiagnosticRestarts(attempt);
  const sourceTracking = formatSourceTracking(attempt.sourceTracking, {
    includeInventoryWarning: false,
  });
  const outcome = [
    includeSourceTracking ? sourceTracking : null,
    staleRestart,
    processCrashRecovery,
    startupRetry,
  ].filter((value): value is string => value !== null);
  const withOutcome = outcome.length > 0 ? `${base}; ${outcome.join("; ")}` : base;
  const withScope = `${withOutcome}; maintenance scope: ${refreshOperationScopeText(attempt)}`;
  return attempt.operationScope === "workspace-runtime"
    ? `${withScope}; maintenance evidence: ${formatDiagnosticEvidence(attempt.diagnosticEvidence)}`
    : withScope;
}

function renderSourceTracking(
  lines: string[],
  attempt: Pick<HealthRefreshAttempt, "sourceTracking">,
): void {
  const sourceTracking = formatSourceTrackingDetails(attempt.sourceTracking);
  if (sourceTracking) lines.push(`**Source discovery**: ${asSentence(sourceTracking)}`);
}

function refreshAttemptLabel(attempt: Pick<HealthRefreshAttempt, "operationScope">): string {
  return attempt.operationScope === "file-runtime"
    ? "File LSP maintenance attempt"
    : "Diagnostic refresh attempt";
}

function staleAssessmentText(
  attempt: Extract<HealthRefreshAttempt, { kind: "completed" }>,
): string {
  if (attempt.staleAssessment.warning) return attempt.staleAssessment.warning;
  const matches = `${attempt.staleAssessment.matchedFileCount} file${plural(attempt.staleAssessment.matchedFileCount)} match the stale-module heuristic`;
  if (attempt.staleAssessment.scope === "file") {
    return `${matches} in the requested file; workspace clustering was not assessed`;
  }
  return attempt.staleAssessment.suspected
    ? `${matches}; a clustered stale-module pattern is suspected`
    : `${matches}; no clustered stale-module pattern is suspected`;
}

function renderLastAttempt(lines: string[], attempt: HealthRefreshAttempt, cwd: string): void {
  const outcome = refreshAttemptOutcome(attempt);
  const label = refreshAttemptLabel(attempt);
  lines.push(
    `**Previous ${label.toLowerCase()}**: ${asSentence(outcome)} Started ${formatRefreshElapsed(Date.now() - attempt.attemptedAt)}; requested evidence scope: ${formatDiagnosticScope(attempt.requestedDiagnosticScope, cwd)}.`,
  );
}

function renderRetainedAttempt(lines: string[], attempt: HealthRefreshAttempt, cwd: string): void {
  const label =
    attempt.operationScope === "file-runtime" ? "File LSP maintenance" : "Diagnostic refresh";
  lines.push(
    `**${label}**: not requested for this call. Previous attempt ${asSentence(refreshAttemptOutcome(attempt))} Started ${formatRefreshElapsed(Date.now() - attempt.attemptedAt)}; requested evidence scope: ${formatDiagnosticScope(attempt.requestedDiagnosticScope, cwd)}.`,
  );
}

function refreshAttemptOutcome(attempt: HealthRefreshAttempt): string {
  if (attempt.kind === "completed") return completedRefreshText(attempt);
  return failedRefreshText(attempt);
}

function failedRefreshText(
  attempt: Extract<HealthRefreshAttempt, { kind: "failed" }>,
  includeSourceTracking = true,
): string {
  const processCrashRecovery = attempt.processCrashRecovery
    ? formatProcessCrashRecovery(attempt.processCrashRecovery)
    : null;
  const startupRetry = attempt.startupRetry ? formatStartupRetry(attempt.startupRetry) : null;
  const staleRestart = formatStaleDiagnosticRestarts(attempt);
  const sourceTracking = includeSourceTracking
    ? formatSourceTracking(attempt.sourceTracking, { includeInventoryWarning: false })
    : null;
  const evidence = attempt.diagnosticEvidence
    ? `; maintenance evidence: ${formatDiagnosticEvidence(attempt.diagnosticEvidence)}`
    : "";
  return `failed — ${stripTrailingPunctuation(attempt.reason)}; maintenance scope: ${refreshOperationScopeText(attempt)}${staleRestart ? `; ${staleRestart}` : ""}${processCrashRecovery ? `; ${processCrashRecovery}` : ""}${startupRetry ? `; ${startupRetry}` : ""}${sourceTracking ? `; ${sourceTracking}` : ""}${evidence}`;
}

function stripTrailingPunctuation(text: string): string {
  return text.replace(/[.!?]+$/, "");
}

function refreshOperationScopeText(attempt: HealthRefreshAttempt): string {
  return attempt.operationScope === "file-runtime" ? "file runtime" : "workspace runtime";
}

function formatStaleDiagnosticRestarts(attempt: {
  kind?: HealthRefreshAttempt["kind"];
  operationScope: HealthRefreshAttempt["operationScope"];
  restartedClients?: number;
}): string | null {
  if (attempt.operationScope !== "workspace-runtime" || attempt.restartedClients === undefined) {
    return null;
  }
  return formatStaleDiagnosticRestartsText(attempt.restartedClients);
}

function renderCapabilityWarningsSection(
  lines: string[],
  report: CapabilityWarningReport | null,
): void {
  if (!report?.hasWarnings) return;

  lines.push("### Capability Warnings");
  lines.push("");

  for (const warning of report.warnings) {
    const lang = warning.language ? `[${warning.language}] ` : "";
    lines.push(`- ⚠ ${lang}${warning.message}`);
    if (warning.detail) lines.push(`  — ${warning.detail}`);
  }
  lines.push("");
}

function renderStatusLine(lines: string[], data: HealthData, semanticRequested: boolean): void {
  if (!semanticRequested) return;

  const routeSummary = formatProjectServerRouteSummary(data.servers);
  lines.push(
    `**LSP**: ${displaySemanticStatus(data)}${routeSummary ? ` — ${routeSummary}` : ""}${data.structuralStatus ? `; **Structural**: ${data.structuralStatus}` : ""}`,
  );
  lines.push("");
}

function renderDiagnosticsSection(lines: string[], data: HealthData, cwd: string): void {
  const observation = data.diagnostics;
  lines.push("### Diagnostics");
  lines.push("");

  if (observation.kind === "not-requested") {
    lines.push("Diagnostics were not requested.");
  } else {
    lines.push(`**Evidence scope**: ${formatDiagnosticScope(observation.scope, cwd)}.`);
    renderFileScopeStatus(lines, observation, cwd);
    // The evidence line is bounded by the client's tracked documents; a file
    // created after the last refresh is pulled on the next pass. Labeling the
    // bound prevents misreading a first-call partial as an exclusion verdict.
    const bound = observation.scope.kind === "tracked-files" ? " (tracked-file bound)" : "";
    lines.push(`**Evidence coverage**: ${formatDiagnosticEvidence(observation.evidence)}${bound}.`);
    lines.push("");
    renderDiagnosticObservation(lines, data, cwd);
  }

  lines.push("");
}

function formatDiagnosticEvidence(evidence: {
  requested: number;
  confirmed: number;
  unconfirmed: number;
  failed: number;
  removed: number;
}): string {
  return `${evidence.requested} requested, ${evidence.confirmed} confirmed, ${evidence.unconfirmed} unconfirmed, ${evidence.failed} failed, ${evidence.removed} removed`;
}

function renderDiagnosticObservation(lines: string[], data: HealthData, cwd: string): void {
  const observation = data.diagnostics;
  if (observation.kind === "not-requested") return;
  if (observation.kind === "unavailable") {
    if (
      observation.scope.kind === "file" &&
      isFileReadinessPending(currentRefreshAttempt(data), data.semanticState)
    ) {
      lines.push("Diagnostics pending — LSP may still be warming; retry shortly.");
    } else {
      lines.push(`Diagnostics unavailable — ${asSentence(observation.reason)}`);
    }
    return;
  }
  const coverage = classifyDiagnosticCoverage(observation);
  if (coverage === "none") {
    renderNoDiagnosticEvidence(lines, observation);
    return;
  }
  if (coverage === "incomplete") {
    renderIncompleteDiagnosticEvidence(lines, data, observation, cwd);
    return;
  }
  if (observation.entries.length === 0) {
    lines.push(confirmedCleanText(observation.scope, observation.evidence.confirmed, cwd));
  } else {
    if (observation.scope.kind === "tracked-files") lines.push(TRACKED_FILES_LIMIT, "");
    renderDiagnosticEntries(lines, data, cwd);
  }
  if (isPassiveTrackedSnapshot(observation.scope, data.refresh)) {
    // A blank line keeps the note out of the preceding diagnostic list item.
    lines.push("", `${PASSIVE_SNAPSHOT_NOTE}.`);
  }
}

type CollectedObservation = Extract<HealthData["diagnostics"], { kind: "completed" | "partial" }>;

/** Zero requested files: nothing was checked, so no clean wording is allowed. */
function renderNoDiagnosticEvidence(lines: string[], observation: CollectedObservation): void {
  const files = observation.scope.kind === "file" ? "requested" : "tracked";
  lines.push(
    `No source diagnostics checked (0 ${files} files). Running servers and source discovery are not diagnostic confirmation.`,
  );
  if (observation.kind === "partial") lines.push(`Limitation: ${asSentence(observation.reason)}`);
  lines.push(`Next: ${DIAGNOSTIC_NEXT_ACTION}.`);
}

/** Some requested files lack confirmation: keep reported messages visible as partial results. */
function renderIncompleteDiagnosticEvidence(
  lines: string[],
  data: HealthData,
  observation: CollectedObservation,
  cwd: string,
): void {
  const { confirmed, requested, removed } = observation.evidence;
  lines.push(
    observation.kind === "partial"
      ? `Diagnostics partially collected — ${asSentence(observation.reason)}`
      : `Diagnostic evidence is incomplete — ${confirmed} of ${requested} requested file${plural(requested)} confirmed${removed > 0 ? `, ${removed} removed` : ""}.`,
  );
  if (observation.entries.length === 0) {
    lines.push("No errors or warnings were reported, but this is not a clean result.");
    return;
  }
  lines.push("");
  lines.push("Partial results:");
  renderDiagnosticEntries(lines, data, cwd);
}

const TRACKED_FILES_LIMIT =
  "Untracked files were not checked; run the project's own typecheck or build for project-wide validation.";

function confirmedCleanText(scope: HealthDiagnosticScope, confirmed: number, cwd: string): string {
  if (scope.kind === "file") {
    return `No errors or warnings in confirmed file \`${makeRelative(cwd, scope.path)}\`. This is a file-level LSP check, not project-wide validation.`;
  }
  const under = scope.filter ? ` under \`${makeRelative(cwd, scope.filter)}\`` : "";
  return `No errors or warnings in ${confirmed} confirmed tracked file${plural(confirmed)}${under}. ${TRACKED_FILES_LIMIT}`;
}

function currentRefreshAttempt(data: HealthData): HealthRefreshAttempt | null {
  return data.refresh.kind === "completed" || data.refresh.kind === "failed" ? data.refresh : null;
}

function asSentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function renderDiagnosticEntries(lines: string[], data: HealthData, cwd: string): void {
  const entries = data.diagnostics.entries;
  if (data.level === "summary") {
    renderDiagnosticSummary(lines, entries);
  } else {
    renderDiagnosticDetails(lines, entries, cwd);
  }
}

function renderDiagnosticSummary(
  lines: string[],
  entries: HealthData["diagnostics"]["entries"],
): void {
  const totalErrors = entries.reduce((sum, entry) => sum + entry.errors, 0);
  const totalWarnings = entries.reduce((sum, entry) => sum + entry.warnings, 0);
  lines.push(
    `${entries.length} file${plural(entries.length)} with issues: ${totalErrors} error${plural(totalErrors)}, ${totalWarnings} warning${plural(totalWarnings)}`,
  );
}

function renderDiagnosticDetails(
  lines: string[],
  entries: HealthData["diagnostics"]["entries"],
  cwd: string,
): void {
  for (const entry of entries) {
    lines.push(
      `- \`${makeRelative(cwd, entry.file)}\` — ${entry.errors} error${plural(entry.errors)}, ${entry.warnings} warning${plural(entry.warnings)}`,
    );
    if (entry.messages) {
      for (const msg of entry.messages) {
        const source = msg.source ? ` [${msg.source}]` : "";
        lines.push(`  - L${msg.line} ${msg.severity}${source}: ${msg.message}`);
      }
    }
  }
}

function renderServersSection(
  lines: string[],
  data: HealthData,
  status: "complete" | "partial" | "unavailable" | undefined,
  cwd: string,
): void {
  lines.push("### Servers");
  lines.push("");
  lines.push("**Inventory scope**: workspace-wide.");
  lines.push("");

  if (status === "unavailable") {
    lines.push(`Server status unavailable — ${displaySemanticStatus(data)}.`);
  } else if (data.servers.length === 0) {
    lines.push("No servers found.");
  } else {
    for (const server of data.servers) {
      const statusIcon = server.status === "running" ? "✓" : "✗";
      const reason = server.statusReason
        ? ` — ${formatProjectServerStatusReason(server.statusReason)}`
        : server.loadingProjects
          ? ", loading projects (symbol queries wait)"
          : "";
      lines.push(
        `- ${statusIcon} **${server.name}** @ \`${formatProjectServerRoot(cwd, server.root)}\` (${server.fileTypes.join(", ")}) — ${server.status}${reason}`,
      );
      renderServerDetails(lines, server);
    }
  }
  lines.push("");
}

function renderServerDetails(lines: string[], server: HealthData["servers"][number]): void {
  for (const detail of [
    formatProjectServerCompiler(server.typescript),
    server.failureMessage,
    formatProjectServerOperationSupport(server.operationSupport),
  ]) {
    if (detail) lines.push(`  - ${detail}`);
  }
}

function displaySemanticStatus(data: HealthData): string {
  return formatSemanticHealthState(data.semanticState);
}

function sectionStatus(
  result: HealthResultAssembly,
  key: HealthSection,
): "complete" | "partial" | "unavailable" | undefined {
  return result.assembled.sections.find((section) => section.key === `health.${key}`)?.status;
}

function formatDiagnosticScope(scope: HealthDiagnosticScope, cwd: string): string {
  if (scope.kind === "file")
    return `live file diagnostic request for \`${makeRelative(cwd, scope.path)}\``;
  return scope.filter
    ? `tracked-file diagnostic snapshot under \`${makeRelative(cwd, scope.filter)}\``
    : "tracked-file diagnostic snapshot";
}

function plural(count: number): string {
  return count === 1 ? "" : "s";
}
