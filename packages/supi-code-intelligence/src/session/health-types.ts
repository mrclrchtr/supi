import type {
  DiagnosticEvidenceSummary,
  FileScopeDecision,
  ProcessCrashRecoveryReport,
  ProjectServerInfo,
  ProjectServerStatusReason,
  ServerOperationSupportMap,
  StartupRetryReport,
} from "@mrclrchtr/supi-lsp/api";
import type { CapabilityWarningReport } from "../analysis/capability/capability-warnings.ts";
import type { SourceTrackingReport } from "../substrate/lsp/source-tracking.ts";

/** Maximum detailed error and warning messages retained for each diagnostic file. */
export const HEALTH_DIAGNOSTIC_MESSAGE_LIMIT = 3;

export type HealthSection = "diagnostics" | "servers";

/** Final semantic-diagnostics readiness after routing and requested recovery. */
export type SemanticHealthState =
  | { readonly kind: "ready" }
  | { readonly kind: "pending"; readonly reason: string }
  | { readonly kind: "inactive"; readonly reason: string }
  | { readonly kind: "disabled"; readonly reason: string }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface HealthWorkflowInput {
  readonly scope?: string;
  readonly refresh?: boolean;
  readonly include?: readonly HealthSection[];
  readonly level?: "summary" | "detailed";
}

export interface HealthServerInfo {
  readonly name: string;
  readonly root: string;
  readonly fileTypes: readonly string[];
  readonly status: ProjectServerInfo["status"];
  readonly statusReason?: ProjectServerStatusReason;
  /** Compiler selection used by this route generation, if automatically resolved. */
  readonly typescript?: ProjectServerInfo["typescript"];
  /** Actionable launch failure, distinct from process recovery status. */
  readonly failureMessage?: string;
  readonly ready: boolean;
  /** Present while the background warm-up loads the route's projects; a symbol query waits for it. */
  readonly loadingProjects?: true;
  /** Negotiated operation support and SuPi planning limitations. */
  readonly operationSupport?: ServerOperationSupportMap;
}

/** A single diagnostic message extracted for detailed health output. */
export interface HealthDiagnosticMessage {
  readonly line: number;
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly source?: string;
}

export interface HealthDiagnosticEntry {
  readonly file: string;
  readonly errors: number;
  readonly warnings: number;
  /** Individual messages, present only in detailed mode. Capped per file. */
  readonly messages?: readonly HealthDiagnosticMessage[];
}

/** The evidence boundary for diagnostics collected by one health request. */
export type HealthDiagnosticScope =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "tracked-files"; readonly filter: string | null };

/** A diagnostic observation that preserves completed-empty, partial, and unavailable states. */
export type HealthDiagnosticObservation =
  | { readonly kind: "not-requested"; readonly entries: readonly HealthDiagnosticEntry[] }
  | {
      readonly kind: "completed";
      readonly scope: HealthDiagnosticScope;
      readonly entries: readonly HealthDiagnosticEntry[];
      readonly evidence: DiagnosticEvidenceSummary;
      /** Tsconfig scope decision for an applicable TypeScript or JavaScript file. */
      readonly scopeStatus?: FileScopeDecision;
    }
  | {
      readonly kind: "partial";
      readonly scope: HealthDiagnosticScope;
      readonly entries: readonly HealthDiagnosticEntry[];
      readonly evidence: DiagnosticEvidenceSummary;
      readonly reason: string;
      /** Tsconfig scope decision for an applicable TypeScript or JavaScript file. */
      readonly scopeStatus?: FileScopeDecision;
    }
  | {
      readonly kind: "unavailable";
      readonly scope: HealthDiagnosticScope;
      readonly entries: readonly HealthDiagnosticEntry[];
      readonly evidence: DiagnosticEvidenceSummary;
      readonly reason: string;
      /** Tsconfig scope decision for an applicable TypeScript or JavaScript file. */
      readonly scopeStatus?: FileScopeDecision;
    };

/** Bounded stale-diagnostic metadata from one refresh attempt. */
export interface HealthStaleAssessment {
  readonly scope: "file" | "workspace";
  readonly suspected: boolean | null;
  readonly matchedFileCount: number;
  readonly warning: string | null;
}

/** Runtime scope of maintenance; it is not the diagnostic result scope. */
export type HealthRefreshOperationScope = "file-runtime" | "workspace-runtime";

/** Readiness result for a file-scoped maintenance attempt. */
export type HealthFileReadiness = "ready" | "pending" | "unavailable";

/** Shared facts for one completed refresh or file-maintenance attempt. */
interface CompletedHealthRefreshAttempt {
  readonly kind: "completed";
  readonly attemptedAt: number;
  /** Wall-clock duration of the attempt, for telemetry. */
  readonly elapsedMs: number;
  /** The diagnostic evidence scope requested by the caller, not the runtime operation scope. */
  readonly requestedDiagnosticScope: HealthDiagnosticScope;
  /** Active clients targeted by the best-effort operation; this is not a confirmed-success count. */
  readonly attemptedActiveClients: number;
  /** File readiness after the bounded wait, when this is file-scoped. */
  readonly fileReadiness?: HealthFileReadiness;
  /** Clients restarted by stale-diagnostic recovery. */
  readonly restartedClients: number;
  /** Separate outcome for process-crash route recovery. */
  readonly processCrashRecovery: ProcessCrashRecoveryReport;
  /** Separate outcome for initial-start retries. */
  readonly startupRetry?: StartupRetryReport;
  readonly staleAssessment: HealthStaleAssessment;
  /**
   * Source discovery and bounded tracking facts for broad refreshes. The
   * report's skipped list describes automatic tracking policy, not capability.
   */
  readonly sourceTracking?: SourceTrackingReport;
}

/** A diagnostic refresh attempt with separate maintenance and result scopes. */
export type HealthRefreshAttempt =
  | (CompletedHealthRefreshAttempt & {
      readonly operationScope: "workspace-runtime";
      /** Final document-level evidence from the refresh or recovery pass. */
      readonly diagnosticEvidence: DiagnosticEvidenceSummary;
    })
  | (CompletedHealthRefreshAttempt & {
      /** File maintenance does not claim a workspace diagnostic refresh. */
      readonly operationScope: "file-runtime";
    })
  | {
      readonly kind: "failed";
      readonly attemptedAt: number;
      /** Wall-clock duration of the attempt, for telemetry. */
      readonly elapsedMs: number;
      readonly requestedDiagnosticScope: HealthDiagnosticScope;
      readonly operationScope: HealthRefreshOperationScope;
      /** Active clients targeted before the operation failed, when available. */
      readonly attemptedActiveClients?: number;
      /** Clients restarted by stale-diagnostic recovery, when available. */
      readonly restartedClients?: number;
      /** Stale-diagnostic assessment, when the recovery pass returned one. */
      readonly staleAssessment?: HealthStaleAssessment;
      /** Evidence collected before the operation failed, when available. */
      readonly diagnosticEvidence?: DiagnosticEvidenceSummary;
      /** Process-crash outcome, when the recovery pass returned one. */
      readonly processCrashRecovery?: ProcessCrashRecoveryReport;
      /** Initial-start retry outcome, when the recovery pass returned one. */
      readonly startupRetry?: StartupRetryReport;
      /**
       * Source discovery and bounded tracking facts for broad refreshes. The
       * report's skipped list describes automatic tracking policy, not capability.
       */
      readonly sourceTracking?: SourceTrackingReport;
      /** File readiness outcome, when a file-scoped attempt failed. */
      readonly fileReadiness?: HealthFileReadiness;
      readonly reason: string;
    };

/** Refresh state for this health call, retaining the prior actual attempt when none ran. */
export type HealthRefreshState =
  | HealthRefreshAttempt
  | {
      readonly kind: "not-requested";
      readonly reason: string;
      readonly lastAttempt: HealthRefreshAttempt | null;
    }
  | {
      readonly kind: "not-attempted";
      readonly reason: string;
      readonly lastAttempt: HealthRefreshAttempt | null;
    };

/** Presentation-neutral health facts. */
export interface HealthData {
  readonly includedSections: readonly HealthSection[];
  /** Final semantic state, or null when no semantic health section was requested. */
  readonly semanticState: SemanticHealthState | null;
  /** Whether server inventory was observed from a live owner or explicit disabled state. */
  readonly serverInventoryAvailable: boolean;
  /** True only when the structural capability is explicitly ready. */
  readonly structuralAvailable?: boolean;
  readonly structuralStatus?: string;
  readonly diagnostics: HealthDiagnosticObservation & {
    /** Broad checks can miss early additions even after a later complete scan. */
    readonly initialInventoryUnavailable?: true;
  };
  /** Server inventory is always workspace-wide, independent of diagnostic scope. */
  readonly servers: readonly HealthServerInfo[];
  readonly refresh: HealthRefreshState;
  readonly level: "summary" | "detailed";
  readonly capabilityWarnings?: CapabilityWarningReport;
}

export type HealthWorkflowOutcome =
  | { readonly kind: "completed"; readonly data: HealthData }
  | { readonly kind: "invalid-input"; readonly message: string }
  | { readonly kind: "unavailable"; readonly reason: string };
