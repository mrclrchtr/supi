/** Session-owned workspace health workflow. */

import type { CapabilityState } from "@mrclrchtr/supi-code-runtime/api";
import { isCodeRequestInterruption } from "@mrclrchtr/supi-code-runtime/api";
import type {
  AutomaticLspPathPolicy,
  LspRuntimeController,
  SemanticReadinessResult,
  WorkspaceDiagnosticReport,
  WorkspaceLspRuntime,
  WorkspaceLspRuntimeState,
} from "@mrclrchtr/supi-lsp/api";
import {
  evaluateCapabilityWarnings,
  gatherCapabilityWarningInput,
} from "../analysis/capability/capability-warnings.ts";
import {
  collectDiagnostics,
  diagnosticScope,
  isScopedFile,
  reportedRemovedFiles,
} from "../analysis/health/diagnostics.ts";
import { describeStructuralState } from "../analysis/health/recovery.ts";
import { deriveWorkspaceSemanticHealthState } from "../analysis/health/semantic-state.ts";
import { collectServers } from "../analysis/health/signals.ts";
import { SEMANTIC_READINESS_TIMEOUT_REASON } from "../analysis/readiness.ts";
import { resolveScope } from "../analysis/search/paths.ts";
import type { LspMaintenanceState } from "../substrate/lsp/source-tracking.ts";
import type { CapabilityAdapter } from "./capability-adapter.ts";
import { collectHealthRefreshAttempt } from "./health-refresh.ts";
import type {
  HealthData,
  HealthDiagnosticScope,
  HealthRefreshAttempt,
  HealthRefreshState,
  HealthSection,
  HealthWorkflowInput,
  HealthWorkflowOutcome,
  SemanticHealthState,
} from "./health-types.ts";
import type { InputValidation } from "./input/common.ts";
import { parseHealthWorkflowInput } from "./input/health-refactor.ts";
import { reportProgress, throwIfAborted, type WorkflowControl } from "./workflow-control.ts";

const DEFAULT_INCLUDE: readonly HealthSection[] = ["diagnostics", "servers"];

export interface HealthWorkflowDeps {
  readonly cwd: string;
  readonly capability: CapabilityAdapter;
  readonly lspController: LspRuntimeController | null;
  /** Project trust for fallback warning reads. */
  readonly projectTrusted?: boolean;
  readonly automaticPathPolicy?: AutomaticLspPathPolicy;
  readonly lastRefreshAttempt: HealthRefreshAttempt | null;
  readonly trackRefreshAttempt: (attempt: HealthRefreshAttempt) => void;
  /** Typed sentinel, source-baseline, and created-source queue state. */
  readonly maintenanceState: LspMaintenanceState;
  /** Commit maintenance state only after a health attempt completes. */
  readonly updateMaintenanceState: (state: LspMaintenanceState) => void;
}

function withInventoryCoverage(
  diagnostics: HealthData["diagnostics"],
  state: LspMaintenanceState,
): HealthData["diagnostics"] {
  if (diagnostics.kind === "not-requested" || diagnostics.scope.kind === "file") return diagnostics;
  return state.initialInventoryUnavailable
    ? { ...diagnostics, initialInventoryUnavailable: true }
    : diagnostics;
}

/** Collect health facts without rendering a public result. */
export async function runHealthWorkflow(
  input: HealthWorkflowInput,
  deps: HealthWorkflowDeps,
  control?: WorkflowControl,
): Promise<HealthWorkflowOutcome> {
  const prepared = prepareHealthRequest(input, deps.cwd);
  if (prepared.kind === "invalid-input") return prepared;
  const { request, scopeFilter, included, level } = prepared.value;
  const semanticRequested = healthNeedsSemantic(included);
  const fileReadinessRequested = included.includes("diagnostics");
  throwIfAborted(control);

  reportProgress(control, {
    intent: "health",
    phase: "collection",
    message: "Collecting workspace health evidence",
  });
  const lspState = deps.capability.getLspRuntimeState(deps.cwd);
  const capabilityStates = deps.capability.getCapabilityStates(deps.cwd);
  const runtime = lspState.kind === "ready" ? lspState.runtime : null;
  const evidenceRuntime =
    lspState.kind === "ready" || lspState.kind === "inactive" ? lspState.runtime : null;
  const serverInventoryAvailable = lspState.kind === "ready" || lspState.kind === "disabled";

  const diagnosticsScope = diagnosticScope(scopeFilter);
  // Report shell and editor changes before any diagnostic evidence is read,
  // including the passive tracked-file snapshot that waits for no readiness.
  if (fileReadinessRequested && runtime) {
    await reportOutsideSourceChanges(runtime, {
      reconfirm: request.refresh !== true && diagnosticsScope.kind === "tracked-files",
      control,
    });
  }
  const refreshCollection = await collectRefreshState({
    refreshRequested: request.refresh === true,
    runtime,
    lspState,
    diagnosticsScope,
    deps,
    control,
  });
  const semanticState = await establishSemanticHealthState({
    requested: semanticRequested,
    fileReadinessRequested,
    runtime,
    scopeFilter,
    lspState,
    capabilityState: capabilityStates.semantic,
    refreshReadiness: refreshCollection.fileReadiness,
    control,
  });
  const semanticReady = semanticState?.kind === "ready";
  throwIfAborted(control);

  const diagnostics = await collectDiagnostics({
    service: semanticReady ? runtime : null,
    evidenceService: evidenceRuntime,
    included,
    scope: diagnosticsScope,
    cwd: deps.cwd,
    unavailableReason: diagnosticUnavailableReason(semanticState),
    detailed: level === "detailed",
    requestControl: control,
    refreshEvidence:
      (refreshCollection.attempt.kind === "completed" ||
        refreshCollection.attempt.kind === "failed") &&
      refreshCollection.attempt.operationScope === "workspace-runtime"
        ? refreshCollection.attempt.diagnosticEvidence
        : undefined,
    refreshReport: refreshCollection.diagnosticReport,
  });
  // A cancellation that landed during diagnostic resolution must not produce
  // a completed health result the caller no longer awaits.
  throwIfAborted(control);
  const servers = collectServers(runtime, included);
  const capabilityWarnings = collectCapabilityWarnings(semanticRequested, deps);

  const data: HealthData = {
    includedSections: included,
    semanticState,
    serverInventoryAvailable,
    structuralAvailable: capabilityStates.structural.kind === "ready",
    structuralStatus: describeStructuralState(capabilityStates.structural),
    diagnostics: withInventoryCoverage(diagnostics, deps.maintenanceState),
    servers,
    refresh: refreshCollection.attempt,
    level,
    capabilityWarnings: capabilityWarnings?.hasWarnings ? capabilityWarnings : undefined,
  };

  throwIfAborted(control);
  // A refresh report delivers retained removals once; passive reads keep them
  // so a later refresh still reports them.
  if (request.refresh === true && runtime) {
    runtime.acknowledgeRemovedTrackedFiles(reportedRemovedFiles(diagnostics, deps.cwd));
  }
  return { kind: "completed", data };
}

/** Bound for re-confirming open documents after reported outside changes. */
const RECONFIRM_MAX_WAIT_MS = 1_000;
const RECONFIRM_QUIET_MS = 100;

/**
 * Report outside source changes and, for a passive tracked-file snapshot,
 * re-collect open-document diagnostics when changes were reported. The report
 * clears every confirmation, so without this the snapshot lists all files as
 * unconfirmed until the server re-publishes them. A failed re-collection keeps
 * that honest unconfirmed snapshot; interruptions propagate.
 */
async function reportOutsideSourceChanges(
  runtime: WorkspaceLspRuntime,
  options: { reconfirm: boolean; control?: WorkflowControl },
): Promise<void> {
  const { control } = options;
  const changed = await runtime.reconcileWorkspaceFiles(control);
  if (!changed || !options.reconfirm) return;
  try {
    await runtime.refreshOpenDiagnostics(
      { maxWaitMs: RECONFIRM_MAX_WAIT_MS, quietMs: RECONFIRM_QUIET_MS },
      control,
    );
  } catch (error) {
    if (isCodeRequestInterruption(error, control)) throw error;
  }
}

function healthNeedsSemantic(included: readonly HealthSection[]): boolean {
  return included.includes("diagnostics") || included.includes("servers");
}

interface SemanticHealthStateOptions {
  requested: boolean;
  /** Whether this call requests file-routed evidence rather than passive inventory. */
  fileReadinessRequested: boolean;
  /** Readiness observed by the explicit refresh phase, when one ran. */
  refreshReadiness?: SemanticReadinessResult;
  runtime: WorkspaceLspRuntime | null;
  scopeFilter: string | null;
  lspState: WorkspaceLspRuntimeState;
  capabilityState: CapabilityState;
  control?: WorkflowControl;
}

async function establishSemanticHealthState(
  options: SemanticHealthStateOptions,
): Promise<SemanticHealthState | null> {
  if (!options.requested) return null;
  if (options.fileReadinessRequested && isScopedFile(options.scopeFilter)) {
    const readiness =
      options.refreshReadiness ??
      (options.runtime
        ? await options.runtime.waitUntilReadyForFile(
            options.scopeFilter,
            undefined,
            options.control,
          )
        : null);
    if (!readiness)
      return deriveWorkspaceSemanticHealthState(options.lspState, options.capabilityState, []);
    if (readiness.kind === "ready") return { kind: "ready" };
    if (readiness.kind === "timeout") {
      return { kind: "pending", reason: SEMANTIC_READINESS_TIMEOUT_REASON };
    }
    return { kind: "unavailable", reason: readiness.reason };
  }
  return deriveWorkspaceSemanticHealthState(
    options.lspState,
    options.capabilityState,
    options.runtime?.getProjectServers() ?? [],
  );
}

function collectCapabilityWarnings(
  semanticRequested: boolean,
  deps: HealthWorkflowDeps,
): HealthData["capabilityWarnings"] {
  if (!semanticRequested) return undefined;
  const report = evaluateCapabilityWarnings(
    gatherCapabilityWarningInput(deps.cwd, deps.lspController, {
      projectTrusted: deps.projectTrusted,
      automaticPathPolicy: deps.automaticPathPolicy,
    }),
  );
  return report.hasWarnings ? report : undefined;
}

interface HealthRefreshStateCollection {
  readonly attempt: HealthRefreshState;
  readonly fileReadiness?: SemanticReadinessResult;
  readonly diagnosticReport?: WorkspaceDiagnosticReport;
}

interface RefreshStateOptions {
  readonly refreshRequested: boolean;
  readonly runtime: WorkspaceLspRuntime | null;
  readonly lspState: WorkspaceLspRuntimeState;
  readonly diagnosticsScope: HealthDiagnosticScope;
  readonly deps: HealthWorkflowDeps;
  readonly control?: WorkflowControl;
}

/** Run the requested workspace-runtime refresh and retain only facts the runtime establishes. */
async function collectRefreshState(
  options: RefreshStateOptions,
): Promise<HealthRefreshStateCollection> {
  const { deps, diagnosticsScope, lspState, runtime } = options;
  if (!options.refreshRequested) {
    return {
      attempt: {
        kind: "not-requested",
        reason: "Refresh was not requested.",
        lastAttempt: deps.lastRefreshAttempt,
      },
    };
  }
  if (!runtime) {
    return {
      attempt: {
        kind: "not-attempted",
        reason: refreshUnavailableReason(lspState),
        lastAttempt: deps.lastRefreshAttempt,
      },
    };
  }

  const attemptedAt = Date.now();
  const operationScope = diagnosticsScope.kind === "file" ? "file-runtime" : "workspace-runtime";
  try {
    reportProgress(options.control, {
      intent: "health",
      phase: "maintenance",
      message: "Refreshing LSP state and sentinel snapshot",
    });
    const attempt = await collectHealthRefreshAttempt({
      runtime,
      diagnosticsScope,
      attemptedAt,
      cwd: options.deps.cwd,
      maintenanceState: options.deps.maintenanceState,
      control: options.control,
      reportRecoveryProgress: () =>
        reportProgress(options.control, {
          intent: "health",
          phase: "recovery",
          message: "Refreshing diagnostics and recovery state",
        }),
    });
    deps.updateMaintenanceState(attempt.maintenanceState);
    deps.trackRefreshAttempt(attempt.attempt);
    return {
      ...attempt,
      ...(attempt.fileReadiness ? { fileReadiness: attempt.fileReadiness } : {}),
    };
  } catch (error) {
    // Cancellation must propagate; a cancelled caller no longer awaits a
    // recorded failed attempt or the refresh data it would carry.
    if (isCodeRequestInterruption(error, options.control)) throw error;
    const attempt: HealthRefreshAttempt = {
      kind: "failed",
      attemptedAt,
      elapsedMs: Date.now() - attemptedAt,
      requestedDiagnosticScope: diagnosticsScope,
      operationScope,
      reason: errorMessage(error),
    };
    deps.trackRefreshAttempt(attempt);
    return { attempt };
  }
}

function refreshUnavailableReason(lspState: WorkspaceLspRuntimeState): string {
  switch (lspState.kind) {
    case "unavailable":
      return `LSP runtime unavailable — ${lspState.reason}`;
    case "disabled":
      return "LSP runtime is disabled by configuration.";
    case "inactive":
      return "LSP runtime is inactive on the current session branch.";
    case "pending":
      return "LSP runtime is still starting.";
    case "ready":
      return "No ready LSP runtime is available.";
  }
}

function diagnosticUnavailableReason(state: SemanticHealthState | null): string {
  if (!state) return "Semantic diagnostics were not requested.";
  return state.kind === "ready" ? "No ready LSP runtime is available." : state.reason;
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "Diagnostic refresh failed.";
}

function prepareHealthRequest(
  input: HealthWorkflowInput,
  cwd: string,
): InputValidation<{
  request: HealthWorkflowInput;
  scopeFilter: string | null;
  included: HealthSection[];
  level: "summary" | "detailed";
}> {
  const parsed = parseHealthWorkflowInput(input);
  if (parsed.kind === "invalid-input") return parsed;
  const request = parsed.value;
  const scope = resolveScope(request.scope, cwd);
  if (scope.kind === "error") return { kind: "invalid-input", message: scope.reason };
  return {
    kind: "valid",
    value: {
      request,
      scopeFilter: scope.path === cwd ? null : scope.path,
      included: request.include === undefined ? [...DEFAULT_INCLUDE] : [...request.include],
      level: request.level ?? "summary",
    },
  };
}
