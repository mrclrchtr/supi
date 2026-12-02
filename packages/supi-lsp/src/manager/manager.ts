// LSP Manager — server pool with lazy spawning and diagnostic collection.
// biome-ignore-all lint/style/noExcessiveLinesPerFile: LspManager stays cohesive; recovery and sync helpers are split into manager-*.ts modules.
import * as fs from "node:fs";
import * as path from "node:path";
import {
  type CFamilyFileAssociationResolver,
  type CodeQueryResult,
  type CodeRequestControl,
  isCodeRequestInterruption,
  throwIfCodeRequestInterrupted,
  unavailableCodeQuery,
} from "@mrclrchtr/supi-code-runtime/api";
import * as projectRoots from "@mrclrchtr/supi-core/project";
import {
  LspClient,
  type LspClientLifecycleTransitionKind,
  RECOVERY_CLIENT_STARTUP_BOUND_MS,
  withTimeout,
} from "../client/client.ts";
import type { ClientDiagnosticSnapshot } from "../client/client-document-state.ts";
import type { ProjectMembership } from "../client/client-typescript-project.ts";

export { RECOVERY_CLIENT_STARTUP_BOUND_MS } from "../client/client.ts";

import {
  recordDebugEvent,
  truncateDebugIdentity as truncateIdentity,
} from "@mrclrchtr/supi-core/debug";
import { resolveToolPath as resolveSessionPath, uriToFile } from "@mrclrchtr/supi-core/path";
import { isMissingFileError } from "../client/client-file-state.ts";
import { getServerForFile } from "../config/config.ts";
import {
  getFileScopeDecision,
  invalidateTsconfigCacheForConfig,
  invalidateTsconfigCacheForConfigDir,
  isProjectConfigFileName,
  isTsconfigApplicableFile,
} from "../config/tsconfig-scope.ts";
import type {
  DetectedProjectServer,
  Diagnostic,
  FileEvent,
  LspConfig,
  ProjectServerInfo,
  ProjectServerStatusReason,
  ServerConfig,
  SymbolInformation,
  WorkspaceSymbol,
} from "../config/types.ts";
import { FileChangeType } from "../config/types.ts";
import { inspectTypeScriptLaunch } from "../config/typescript-launch.ts";
import { getTypeScript } from "../config/typescript-module.ts";
import { type BatchedRequestControl, boundCwd, RequestTimingBatch } from "../debug-telemetry.ts";
import {
  accumulateOutstandingDiagnostics,
  collectDiagnosticSummaryCounts,
  createOutstandingDiagnosticSummary,
  relativeFilePathFromUri,
} from "../diagnostics/diagnostic-summary.ts";
import {
  type DiagnosticEvidenceDocument,
  type DiagnosticEvidenceSummary,
  preferEvidenceDocument,
  summarizeDiagnosticEvidence,
} from "../diagnostics/evidence.ts";
import { WorkspaceFileChangeTracker } from "../diagnostics/workspace-file-changes.ts";
import {
  scanWorkspaceSentinels as scanAutomaticWorkspaceSentinels,
  syncWorkspaceSentinelSnapshot as syncAutomaticWorkspaceSentinelSnapshot,
  type WorkspaceSentinelScanOptions,
  type WorkspaceSentinelSyncResult,
} from "../diagnostics/workspace-sentinels.ts";
import {
  scanWorkspaceSources as scanAutomaticWorkspaceSources,
  type WorkspaceSourceInventory,
} from "../diagnostics/workspace-sources.ts";
import { MAX_RENAME_DOCUMENTS } from "../provider/semantic-edit-discovery.ts";
import { raceRequestControl } from "../session/readiness.ts";
import {
  emptyProcessCrashRecoveryReport,
  emptyStartupRetryReport,
  type ProcessCrashRecoveryReport,
  type ScopeDecisionEntry,
  type ScopeDecisionSummary,
  type StartupRetryReport,
  type WorkspaceDiagnosticReport,
} from "../session/runtime-diagnostics.ts";
import { scanProjectCapabilities } from "../session/scanner.ts";
import {
  type BulkTrackFileOutcome,
  type BulkTrackFilesResult,
  MAX_BULK_TRACK_FILES,
} from "../session/workspace-lsp-runtime.ts";
import {
  displayRelativeFilePath,
  formatCoverageSummaryText,
  formatOutstandingDiagnosticsSummaryText,
  isPathRelevant,
  normalizeRelevantPaths,
  shouldIgnoreLspPath,
} from "../summary.ts";
import { commandExists } from "../utils.ts";
import {
  type AutomaticLspPathPolicy,
  createDefaultAutomaticLspPathPolicy,
} from "../workspace-path-policy.ts";
import {
  closeFileAcrossClients,
  pruneMissingFilesFromClients,
  refreshOpenDiagnosticsForClients,
} from "./manager-client-state.ts";
import {
  collectOutstandingDiagnosticsDetailed,
  syncClientFileAndGetDiagnostics,
} from "./manager-diagnostics.ts";
import { clientKey, rememberKnownRoot, resolveRootForFile } from "./manager-helpers.ts";
import {
  boundProcessCrashFailureMessage,
  buildProcessCrashRecoveryReport,
  buildStartupRetryReport,
  type ProcessCrashRecoveryRouteResult,
  type StartupRetryRouteResult,
} from "./manager-process-crash-report.ts";
import { buildProjectServerInfo } from "./manager-project-info.ts";
import { RemovedTrackedFileLedger } from "./manager-removal-ledger.ts";
import type {
  ActiveCoverageSummaryEntry,
  CoverageSummaryEntry,
  DiagnosticSummary,
  ManagerStatus,
  OutstandingDiagnosticSummaryEntry,
  ServerStatus,
} from "./manager-types.ts";
import {
  discoverTypeScriptProjectConfigs,
  findSkippedImplementationProjects,
  findUnloadedTypeScriptProjects,
  singleProjectImplementationReason,
  typeScriptCoverageGapReason,
} from "./manager-typescript-coverage.ts";
import {
  recoverWorkspaceDiagnostics as recoverWorkspaceDiagnosticsImpl,
  type WorkspaceRecoveryResult,
} from "./manager-workspace-recovery.ts";
import {
  findWorkspaceSymbolWarmTargets,
  getWorkspaceSymbolWarmPosition,
  isWithinAnyScope,
  limitWorkspaceSymbolWarmRoots,
} from "./manager-workspace-symbol.ts";
import { isFileLocalTopLevelDeclaration } from "./typescript-file-local.ts";
import {
  collectWorkspaceSymbols,
  joinWorkspaceSymbolReasons,
  type WorkspaceSymbolCollection,
  workspaceSymbolCollectionResult,
  workspaceSymbolCoverageGap,
} from "./workspace-symbol-collection.ts";

type UnavailableReason = "missing-command" | "start-failed" | "runtime-error";

/** Maximum tracked-file entries retained in one scope-decision telemetry summary. */
const SCOPE_DECISION_MAX_ENTRIES = 24;
const MAX_CONCURRENT_BULK_TRACKS = 4;

interface ScopeDecisionAccumulator {
  entries: ScopeDecisionEntry[];
  counts: ScopeDecisionSummary["counts"];
  basisCounts: Record<string, number>;
}

function accumulateScopeDecision(
  accumulator: ScopeDecisionAccumulator,
  file: string,
  decision: ReturnType<typeof getFileScopeDecision>,
): void {
  const statusKey =
    decision.status === "no-config"
      ? "noConfig"
      : decision.status === "out-of-tree"
        ? "outOfTree"
        : decision.status;
  accumulator.counts[statusKey]++;
  if (decision.basis) {
    accumulator.basisCounts[decision.basis] = (accumulator.basisCounts[decision.basis] ?? 0) + 1;
  }
  if (accumulator.entries.length < SCOPE_DECISION_MAX_ENTRIES) {
    accumulator.entries.push({ file, status: decision.status, basis: decision.basis });
  }
}

type FileRoute = {
  serverName: string;
  serverConfig: ServerConfig;
  root: string;
  key: string;
};

function validateRenameEnrollmentFiles(
  client: LspClient,
  files: readonly string[],
  routeKey: string,
  routeForFile: (file: string) => string | null,
): string | null {
  if (files.length > MAX_RENAME_DOCUMENTS) {
    return "Rename affects too many files to synchronize safely.";
  }
  if (files.length === 0) return "Rename returned no text-edit documents.";
  let canonicalRoot: string;
  try {
    canonicalRoot = fs.realpathSync(client.root);
    if (!fs.statSync(canonicalRoot).isDirectory()) throw new Error("not a directory");
  } catch {
    return "The semantic route root is not available.";
  }
  for (const file of files) {
    if (!path.isAbsolute(file) || path.normalize(file) !== file) {
      return `Rename target "${file}" is not a normalized path.`;
    }
    const pathError = validateRenameTargetFile(file, canonicalRoot);
    if (pathError) return pathError;
    if (routeForFile(file) !== routeKey) {
      return `Rename target "${file}" uses another semantic route.`;
    }
  }
  return null;
}

function validateRenameTargetFile(file: string, canonicalRoot: string): string | null {
  let canonicalFile: string;
  try {
    const canonicalParent = fs.realpathSync(path.dirname(file));
    if (!fs.lstatSync(file).isFile()) {
      return `Rename target "${file}" is not a regular file.`;
    }
    canonicalFile = fs.realpathSync(file);
    if (
      path.resolve(canonicalFile) !== path.resolve(path.join(canonicalParent, path.basename(file)))
    ) {
      return `Rename target "${file}" resolves through a file link.`;
    }
  } catch {
    return `Rename target "${file}" is not a readable file.`;
  }
  return projectRoots.isWithinOrEqual(canonicalRoot, canonicalFile)
    ? null
    : `Rename target "${file}" is outside the semantic route root.`;
}

type ClientRestartResult = {
  key: string;
  serverName: string;
  files: string[];
  restarted: boolean;
};

export type ManagerLifecycleTransitionKind =
  | LspClientLifecycleTransitionKind
  | "recovery"
  | "retirement";

/** Package-internal aggregate lifecycle snapshot for the runtime controller. */
export interface ManagerLifecycleTransition {
  readonly kind: ManagerLifecycleTransitionKind;
  readonly semanticReady: boolean;
  readonly projectServers: readonly ProjectServerInfo[];
}

type ManagerLifecycleListener = (transition: ManagerLifecycleTransition) => void;

type FileClientRequestOptions = {
  /** Reject known input changes while this call's first open waits to dispatch original parameters. */
  protectInputs?: boolean;
  /** Allow this request to start the route's one process-crash recovery. */
  recoverProcessCrash?: boolean;
  /** Control only this caller's wait for a shared replacement. */
  control?: CodeRequestControl;
  /** Receives why a routed client could not open the file; not called for interruptions. */
  onOpenFailure?: (reason: string) => void;
};

interface FileReadinessResult {
  client: LspClient | null;
  processCrashRecovery: ProcessCrashRecoveryReport;
  startupRetry: StartupRetryReport;
}

interface FileReadinessCallbacks {
  readonly onProcessCrashRecovery?: (report: ProcessCrashRecoveryReport) => void;
  readonly onStartupRetry?: (report: StartupRetryReport) => void;
}

interface FailedStartState {
  readonly serverName: string;
  readonly root: string;
  readonly failureMessage?: string;
}

interface ExplicitRouteCandidate {
  readonly route: FileRoute;
  readonly processCrashRecovery?: ProcessCrashRecoveryState;
  readonly startupFailure?: FailedStartState;
}

interface ExplicitRouteAttemptResult {
  readonly candidate: ExplicitRouteCandidate;
  readonly kind: "startup" | "discovery" | "process-crash" | "none";
  readonly client: LspClient | null;
  readonly attempted: boolean;
  readonly failureMessage?: string;
}

interface ExplicitRouteAttemptLease {
  readonly promise: Promise<ExplicitRouteAttemptResult>;
  users: number;
  settled: boolean;
}

interface ExplicitRouteClassification {
  startupResult?: StartupRetryRouteResult;
  processResult?: ProcessCrashRecoveryRouteResult;
  failure?: string;
  failedFiles: string[];
}

interface ProcessCrashRecoveryState {
  /** The one automatic attempt is consumed when a replacement starts. */
  attemptConsumed: boolean;
  /** Current user-facing reason, or undefined after successful recovery. */
  statusReason: ProjectServerStatusReason | undefined;
  /** The failed generation whose tracked files must be restored. */
  failedClient: LspClient;
  /** Files tracked by the failed route at the time of the crash. */
  files: string[];
  /** Shared replacement startup and document-restoration operation. */
  pending: Promise<LspClient | null> | null;
  /** Start time for the current replacement attempt, when one exists. */
  attemptStartedAt?: number;
  /** Bounded caught Error.message from a failed replacement startup. */
  failureMessage?: string;
}

type ProcessCrashDemandResult = {
  /** Whether at least one crashed route supports the operation. */
  hasSupport: boolean;
  /** Whether replacement work changed the route set and needs a fresh pass. */
  requiresFreshEvidence: boolean;
  /** Separate route-level result for this explicit process-crash demand. */
  processCrashRecovery: ProcessCrashRecoveryReport;
  /** Separate result for explicit initial-start retries. */
  startupRetry: StartupRetryReport;
  /** Required routes that remain unavailable after shared recovery settles. */
  failures: string[];
  /** In-scope tracked files from required routes that remain unavailable. */
  failedFiles: string[];
};

type ProcessCrashRecoverySnapshot = {
  readonly key: string;
  /** Mutable state handle used only to await the shared replacement. */
  readonly recovery: ProcessCrashRecoveryState;
  readonly failedClient: LspClient;
  readonly name: string;
  readonly root: string;
  readonly statusReason: NonNullable<ProcessCrashRecoveryState["statusReason"]>;
  readonly files: readonly string[];
};

type RequiredProcessCrashDemand = {
  snapshot: ProcessCrashRecoverySnapshot;
  failedFiles: readonly string[];
};

type ImmediateProcessCrashDemand = {
  route: ProcessCrashRecoveryRouteResult;
  failedFiles: readonly string[];
  reportOnly: boolean;
};

type ProcessCrashDemandSelection = {
  immediate: ImmediateProcessCrashDemand[];
  required: RequiredProcessCrashDemand[];
};

type ProcessCrashRecoveryTelemetryOutcome =
  | "attempt"
  | "success"
  | "failure"
  | "exhausted"
  | "cancelled";

// ── LspManager ────────────────────────────────────────────────────────
export class LspManager {
  /** Active clients keyed by "serverName:root" */
  private clients = new Map<string, LspClient>();
  /** Per-root startup failures keyed by "serverName:root" */
  private unavailable = new Map<string, UnavailableReason>();
  /** Initial-start failures that an explicit health refresh may retry. */
  private failedStarts = new Map<string, FailedStartState>();
  /** Shared explicit route attempts for concurrent health refresh calls. */
  private explicitRouteAttempts = new Map<string, ExplicitRouteAttemptLease>();
  /** Memoized per-command availability of LSP server binaries on PATH */
  private commandAvailability = new Map<string, boolean>();
  /** Guards against concurrent client creation for the same server:root key. */
  private pendingStarts = new Map<string, Promise<LspClient | null>>();
  /** Prevent retired route owners from publishing work after root removal. */
  private routeRetirementGenerations = new Map<string, number>();
  /** Retired route keys stay blocked until the same path is again a directory. */
  private retiredRoutes = new Set<string>();
  /** Runtime-owned cleanup for clients removed by route retirement. */
  private retiredClientShutdowns = new Set<Promise<void>>();
  /** Tracked files removed from disk until a diagnostic report shows them. */
  private readonly removedTrackedFiles = new RemovedTrackedFileLedger();
  /** Shared diagnostic-recovery restart for each replaceable client route. */
  private pendingRestarts = new Map<string, Promise<{ files: string[]; restarted: boolean }>>();
  /** Monotonic ownership generation for each replaceable client route. */
  private clientGenerations = new Map<string, number>();
  /** Preferred project roots discovered by proactive scan or lazy startup */
  private knownRoots = new Map<string, string[]>();
  /** Monotonic workspace invalidation generation advanced by each invalidation event. */
  private invalidationEpoch = 0;
  /** Invalidation generation in which each route last received a recovery restart. */
  private recoveryRestartEpochs = new Map<string, number>();
  /**
   * Files already probed for workspace-symbol warm-up, with the project
   * membership the server reported. `inferred` probes stay recorded so they
   * are not reopened, but they do not prove project coverage.
   */
  private warmedWorkspaceSymbolFiles = new Map<string, ProjectMembership>();
  /**
   * Routes and scopes whose every project root was probed, with the coverage
   * limit that pass left behind (`null` when none). `workspace/symbol` on a
   * TypeScript server searches only loaded projects, so a result is complete
   * only after such a pass.
   */
  private warmedWorkspaceSymbolRoutes = new Map<string, string | null>();
  /** In-flight all-roots warm-up passes; concurrent queries wait instead of reopening files. */
  private pendingWorkspaceSymbolRouteWarmups = new Map<string, Promise<void>>();
  /**
   * Background all-roots passes by client key (`clientKey`, not the warm-pass
   * route key); no caller owns them, so shutdown and route restart abort them.
   */
  private backgroundWorkspaceSymbolWarmups = new Map<
    string,
    /** `loading` turns true once the client is ready and the pass opens files. */
    { abort: AbortController; loading: boolean }
  >();
  /**
   * Advances when a warm-up opens a file on any route. Rows collected across
   * an advance may miss the project that open loaded.
   */
  private workspaceSymbolLoadGeneration = 0;
  /** Advances on a project-config change; a pass that spans one must not be recorded. */
  private projectConfigGeneration = 0;
  /** Project roots whose semantic state was warmed with a readiness probe. */
  private warmedSemanticProjects = new Set<string>();
  /** In-flight warm-up probes keyed by project key so concurrent callers share one probe. */
  private pendingWarmProbes = new Map<string, Promise<void>>();
  /** Loadable TypeScript project configs per route root; cleared when a config changes. */
  private typeScriptProjectConfigs = new Map<string, string[]>();
  /** One process-crash recovery budget and shared replacement per route. */
  private processCrashRecoveries = new Map<string, ProcessCrashRecoveryState>();
  /** Client generations that completed the initialize handshake. */
  private initializedClientGenerations = new Map<string, number>();
  /** Client generations whose process-failure fact was already handled. */
  private handledCrashGenerations = new Map<string, number>();
  /** Prevent late startup and lifecycle callbacks from republishing after shutdown. */
  private shuttingDown = false;
  /** Source-file change detection for edits that bypass the write tools; null until started. */
  private workspaceFileChanges: WorkspaceFileChangeTracker | null = null;
  /** Number of detected change batches sent to clients; lets callers see whether a reconcile reported any. */
  private detectedWorkspaceChangeBatches = 0;
  /** Coalesce per-file tracking transitions into one bulk transition. */
  private trackedFilesBatchDepth = 0;
  private trackedFilesBatchChanged = false;
  // biome-ignore lint/complexity/useMaxParams: the host passes one fixed association snapshot with the existing runtime dependencies
  constructor(
    private readonly config: LspConfig,
    private readonly cwd: string,
    private readonly onLifecycleTransition?: ManagerLifecycleListener,
    private readonly automaticPathPolicy: AutomaticLspPathPolicy = createDefaultAutomaticLspPathPolicy(
      cwd,
    ),
    private readonly fileAssociations?: CFamilyFileAssociationResolver,
  ) {}
  getCwd(): string {
    return this.cwd;
  }

  // ── Public API ────────────────────────────────────────────────────
  registerDetectedServers(detected: DetectedProjectServer[]): void {
    this.knownRoots = projectRoots.buildKnownRootsMap(
      detected.filter((entry) => this.automaticPathPolicy.isEligible(entry.root, "directory")),
    );
  }
  /** Check configured routing only, independently of executable availability or startup state. */
  hasConfiguredServerForFile(filePath: string): boolean {
    return getServerForFile(this.config, resolveSessionPath(this.cwd, filePath)) !== null;
  }

  /** Observe a retained initial-start failure without retrying or conflating process-crash recovery. */
  hasFailedStartupForFile(filePath: string): boolean {
    const route = this.resolveFileRoute(filePath);
    if (!route || this.processCrashRecoveries.has(route.key)) return false;
    const reason = this.unavailable.get(route.key);
    return reason === "start-failed" || reason === "missing-command";
  }

  /** Check whether a file path has an available LSP server for explicit semantic operations. */
  canServeFile(filePath: string): boolean {
    const route = this.resolveFileRoute(filePath);
    if (!route) return false;
    if (this.getUnavailableReason(route.key, route.serverName, route.root)) return false;
    if (this.clients.get(route.key)?.status === "running") return true;
    const launch = inspectTypeScriptLaunch(route.serverName, route.serverConfig, route.root);
    // A broken selection is a route failure, not an absent executable. Let
    // startup record it so lazy readiness and health expose the actual error.
    return Boolean(launch.failureMessage) || this.isServerCommandAvailable(launch.command);
  }

  /**
   * Return an exhausted process-crash outcome for a file readiness result.
   * This is a passive read and never starts recovery. A crashed or pending
   * route has no final result until an explicit operation observes it.
   */
  getProcessCrashRecoveryReportForFile(filePath: string): ProcessCrashRecoveryReport | null {
    const route = this.resolveFileRoute(resolveSessionPath(this.cwd, filePath));
    const recovery = route ? this.processCrashRecoveries.get(route.key) : undefined;
    if (!route || recovery?.statusReason !== "process-crash-recovery-exhausted") return null;
    return buildProcessCrashRecoveryReport(
      [
        {
          name: route.serverName,
          root: route.root,
          outcome: "recovery-exhausted",
        },
      ],
      this.cwd,
    );
  }

  /**
   * Check whether a file should participate in automatic LSP work.
   * This is stricter than {@link canServeFile} and applies the workspace path
   * policy plus tsconfig diagnostic suppression.
   */
  isSupportedSourceFile(filePath: string): boolean {
    if (!this.isAutomaticScopePath(filePath)) return false;
    return this.canServeFile(filePath);
  }

  /** Inventory automatic workspace sentinels with the runtime policy. */
  scanWorkspaceSentinels(options: WorkspaceSentinelScanOptions = {}): Map<string, number> {
    return scanAutomaticWorkspaceSentinels(this.cwd, {
      ...options,
      policy: this.automaticPathPolicy,
    });
  }

  /** Scan configured LSP source extensions with the runtime path policy. */
  scanWorkspaceSources(control?: CodeRequestControl): Promise<WorkspaceSourceInventory> {
    return scanAutomaticWorkspaceSources(this.cwd, {
      fileTypes: this.sourceFileTypes(),
      policy: this.automaticPathPolicy,
      control,
    });
  }

  private sourceFileTypes(): string[] {
    return Object.values(this.config.servers).flatMap((server) => server.fileTypes);
  }

  /**
   * Record the source-file baseline for change detection. Changes made after
   * the baseline and outside the write tools are reported by
   * {@link reconcileWorkspaceFiles}.
   */
  startWorkspaceFileTracking(): Promise<void> {
    if (this.shuttingDown) return Promise.resolve();
    this.workspaceFileChanges ??= new WorkspaceFileChangeTracker({
      root: this.cwd,
      fileTypes: this.sourceFileTypes(),
      policy: this.automaticPathPolicy,
      onChanges: (events, pass) => this.applyDetectedWorkspaceChanges(events, pass.durationMs),
    });
    return this.workspaceFileChanges.start();
  }

  /**
   * Compare source files with the previous snapshot and send the Created,
   * Changed, and Deleted events to running clients as watched-file changes.
   * Resolves to whether changes were reported while it ran; false before
   * tracking starts.
   */
  async reconcileWorkspaceFiles(): Promise<boolean> {
    const before = this.detectedWorkspaceChangeBatches;
    await this.workspaceFileChanges?.reconcile();
    return this.detectedWorkspaceChangeBatches !== before;
  }

  private applyDetectedWorkspaceChanges(events: FileEvent[], durationMs: number): void {
    if (this.shuttingDown) return;
    this.detectedWorkspaceChangeBatches++;
    this.clearAllPullResultIds();
    this.applyWorkspaceWrites(events);
    recordDebugEvent({
      source: "lsp",
      level: "debug",
      category: "workspace-files.reconcile",
      message: `Reported ${events.length} source-file changes made outside the write tools`,
      cwd: boundCwd(this.cwd),
      data: {
        created: events.filter((event) => event.type === FileChangeType.Created).length,
        changed: events.filter((event) => event.type === FileChangeType.Changed).length,
        deleted: events.filter((event) => event.type === FileChangeType.Deleted).length,
        durationMs,
      },
    });
  }

  /** Refresh the automatic workspace sentinel with the runtime policy. */
  syncWorkspaceSentinelSnapshot(
    previous: Map<string, number>,
    options: WorkspaceSentinelScanOptions = {},
  ): WorkspaceSentinelSyncResult {
    return syncAutomaticWorkspaceSentinelSnapshot(this.cwd, previous, {
      ...options,
      policy: this.automaticPathPolicy,
    });
  }

  /** Apply automatic path exclusions plus diagnostic tsconfig suppression. */
  private isAutomaticScopePath(filePath: string): boolean {
    return !shouldIgnoreLspPath(filePath, this.cwd, this.automaticPathPolicy);
  }

  private isServerCommandAvailable(command: string): boolean {
    // Only memoize positive lookups. A negative result may become stale if the
    // user installs the binary mid-session (e.g. `mise install`), and
    // getClientForFile calls commandExists directly — caching false here would
    // leave runtime guidance permanently dormant while client spawning can
    // still succeed.
    if (this.commandAvailability.get(command) === true) return true;
    const available = commandExists(command);
    if (available) this.commandAvailability.set(command, true);
    return available;
  }

  private getUnavailableReason(
    key: string,
    serverName: string,
    root: string,
  ): UnavailableReason | null {
    const reason = this.unavailable.get(key);
    if (!reason) return null;

    const config = this.config.servers[serverName];
    if (reason === "missing-command" && config) {
      const launch = inspectTypeScriptLaunch(serverName, config, root);
      if (!launch.failureMessage && this.isServerCommandAvailable(launch.command)) {
        this.unavailable.delete(key);
        return null;
      }
    }

    return reason;
  }

  /** Return the open document version without starting a server. */
  getOpenDocumentVersion(filePath: string): number | null {
    const resolvedPath = resolveSessionPath(this.cwd, filePath);
    return (
      this.getExistingClientForFile(resolvedPath)?.getOpenDocumentVersion(resolvedPath) ?? null
    );
  }

  /** Return the open document text last synchronized to the server, without starting one. */
  getOpenDocumentContent(filePath: string): string | null {
    const resolvedPath = resolveSessionPath(this.cwd, filePath);
    return (
      this.getExistingClientForFile(resolvedPath)?.getOpenDocumentContent(resolvedPath) ?? null
    );
  }

  /**
   * Coverage gap for a project-wide TypeScript request answered by `client`.
   *
   * Returns a partial-result reason when a TypeScript project that includes
   * `filePath` owns neither an open file nor a file in `resultFiles`, so
   * tsserver may not have searched it; otherwise null. Non-TypeScript routes
   * always return null.
   *
   * Implementation requests not known to use the native backend report every
   * other project instead: tsserver searches only the file's own project.
   *
   * No gap applies when `position` (zero-based) names a top-level declaration
   * its module does not export: no other project can reference it.
   */
  typeScriptProjectCoverageGap(
    client: LspClient,
    filePath: string,
    request: "references" | "implementation",
    evidence: {
      readonly resultFiles?: readonly string[];
      readonly position?: { readonly line: number; readonly character: number };
    } = {},
  ): string | null {
    const { resultFiles = [], position } = evidence;
    if (client.name !== "typescript") return null;
    const rootKey = path.resolve(client.root);
    let configs = this.typeScriptProjectConfigs.get(rootKey);
    if (!configs) {
      configs = discoverTypeScriptProjectConfigs(rootKey, this.automaticPathPolicy);
      this.typeScriptProjectConfigs.set(rootKey, configs);
    }
    const file = resolveSessionPath(this.cwd, filePath);
    if (position && isFileLocalTopLevelDeclaration(file, position)) return null;
    if (request === "implementation" && client.typescriptSelection?.backend !== "native") {
      const skipped = findSkippedImplementationProjects({ file, cwd: this.cwd, configs });
      return skipped.length > 0 ? singleProjectImplementationReason(skipped) : null;
    }
    const unloaded = findUnloadedTypeScriptProjects({
      file,
      cwd: this.cwd,
      openFiles: client.openFiles,
      resultFiles,
      configs,
    });
    return unloaded.length > 0 ? typeScriptCoverageGapReason(unloaded, this.cwd) : null;
  }

  /** Get or create an LSP client for the given file. */
  async getClientForFile(
    filePath: string,
    options: FileClientRequestOptions = {},
  ): Promise<LspClient | null> {
    throwIfCodeRequestInterrupted(options.control);
    if (this.shuttingDown) return null;
    if (options.recoverProcessCrash) this.retireMissingProjectRoots();
    const route = this.resolveFileRoute(filePath);
    if (!route) return null;

    const recovery = this.processCrashRecoveries.get(route.key);
    if (recovery && (recovery.pending !== null || recovery.statusReason)) {
      if (!options.recoverProcessCrash) return null;
      return this.acquireProcessCrashReplacement(recovery, route, options.control);
    }
    // A recovered route keeps its consumed budget but has no active reason.
    // Passive callers can use its running client normally.

    return this.startServerForRoot(route.serverName, route.root, options.control);
  }
  async startServerForRoot(
    serverName: string,
    root: string,
    control?: CodeRequestControl,
    options: { retryFailedStart?: boolean } = {},
  ): Promise<LspClient | null> {
    throwIfCodeRequestInterrupted(control);
    if (this.shuttingDown) return null;
    const serverConfig = this.config.servers[serverName];
    if (!serverConfig) return null;
    const key = clientKey(serverName, root);
    const retryFailedStart = options.retryFailedStart === true;
    if (this.shouldBlockRetiredRoute(key, root, retryFailedStart)) return null;
    const routeGeneration = this.getRouteRetirementGeneration(key);
    if (retryFailedStart) this.unavailable.delete(key);
    if (!retryFailedStart && this.getUnavailableReason(key, serverName, root)) return null;

    // Return existing client
    const existing = this.clients.get(key);
    if (existing && existing.status === "running") return existing;

    // A crashed route is retained until evidence demand starts its shared
    // replacement. Proactive starts must not consume that budget.
    if (existing && existing.status === "error" && this.processCrashRecoveries.has(key)) {
      return null;
    }

    // If existing client errored, remove it
    if (existing && existing.status === "error") {
      this.clients.delete(key);
      this.unavailable.set(key, "runtime-error");
      this.failedStarts.set(key, {
        serverName,
        root,
        failureMessage: "The LSP client is not running.",
      });
      this.clearWarmedWorkspaceSymbolFiles(existing.name, existing.root);
      this.clearWarmedSemanticProjects(existing.name, existing.root);
      this.clearPendingWarmProbes(existing.name, existing.root);
      if (!retryFailedStart) return null;
      this.unavailable.delete(key);
    }

    // Deduplicate concurrent starts for the same server:root pair.
    // This prevents spawning duplicate server processes when two
    // callers race through getClientForFile before either await yields.
    const pending = this.pendingStarts.get(key);
    if (pending) return raceRequestControl(pending, control);

    const startPromise = this.performStart(
      { serverName, serverConfig, root, key },
      routeGeneration,
    );
    this.pendingStarts.set(key, startPromise);
    // Keep the shared startup registered until it settles. A cancelled
    // caller only stops waiting; it must not allow a duplicate route start.
    void startPromise
      .finally(() => {
        if (this.pendingStarts.get(key) === startPromise) this.pendingStarts.delete(key);
      })
      .catch(() => {});
    return raceRequestControl(startPromise, control);
  }

  private createClient(
    serverName: string,
    serverConfig: ServerConfig,
    root: string,
    key: string,
  ): LspClient {
    const generation = (this.clientGenerations.get(key) ?? 0) + 1;
    this.clientGenerations.set(key, generation);
    let client: LspClient;
    client = new LspClient(
      serverName,
      serverConfig,
      root,
      (kind) => {
        this.handleClientLifecycle(key, generation, client, kind);
      },
      this.cwd,
      this.fileAssociations,
      (filePath) => this.removedTrackedFiles.record(filePath),
    );
    return client;
  }

  private handleClientLifecycle(
    key: string,
    generation: number,
    client: LspClient,
    kind: LspClientLifecycleTransitionKind,
  ): void {
    if (this.shuttingDown) return;
    if (this.clientGenerations.get(key) !== generation) return;
    if (this.clients.get(key) !== client) return;

    if (kind === "startup") {
      this.initializedClientGenerations.set(key, generation);
    }
    if (kind === "crash") {
      if (this.handledCrashGenerations.get(key) === generation) return;
      this.handledCrashGenerations.set(key, generation);
      if (this.initializedClientGenerations.get(key) === generation) {
        this.handleInitializedClientCrash(key, client);
      }
    }

    if (kind === "tracked-files" && this.trackedFilesBatchDepth > 0) {
      this.trackedFilesBatchChanged = true;
      return;
    }

    const aggregateKind =
      kind === "readiness" && generation > 1 && client.ready ? "recovery" : kind;
    this.publishLifecycle(aggregateKind);
  }

  private handleInitializedClientCrash(key: string, client: LspClient): void {
    const existing = this.processCrashRecoveries.get(key);
    if (existing?.attemptConsumed) {
      existing.failedClient = client;
      existing.files = this.trackedFilesForClient(client);
      this.unavailable.set(key, "runtime-error");
      if (existing.statusReason !== "process-crash-recovery-exhausted") {
        existing.statusReason = "process-crash-recovery-exhausted";
        this.recordProcessCrashRecoveryEvent(
          client.name,
          client.root,
          "exhausted",
          existing.pending !== null ? existing.attemptStartedAt : Date.now(),
        );
      }
      return;
    }

    this.processCrashRecoveries.set(key, {
      attemptConsumed: false,
      statusReason: "process-crashed",
      failedClient: client,
      files: this.trackedFilesForClient(client),
      pending: null,
      failureMessage: undefined,
    });
  }

  private trackedFilesForClient(client: LspClient): string[] {
    const files = new Set(client.openFiles);
    for (const document of client.getDiagnosticSnapshot().documents) {
      files.add(uriToFile(document.uri));
    }
    return Array.from(files);
  }

  private waitForProcessCrashRecovery(
    recovery: ProcessCrashRecoveryState,
    control?: CodeRequestControl,
  ): Promise<LspClient | null> {
    if (!recovery.pending) return Promise.resolve(null);
    return raceRequestControl(recovery.pending, control);
  }

  private acquireProcessCrashReplacement(
    recovery: ProcessCrashRecoveryState,
    route: FileRoute,
    control?: CodeRequestControl,
    options: { allowExhausted?: boolean } = {},
  ): Promise<LspClient | null> {
    if (recovery.pending) return this.waitForProcessCrashRecovery(recovery, control);
    const automaticAttempt =
      recovery.statusReason === "process-crashed" && !recovery.attemptConsumed;
    const explicitAttempt =
      options.allowExhausted === true &&
      recovery.statusReason === "process-crash-recovery-exhausted";
    if ((automaticAttempt || explicitAttempt) && !this.shuttingDown) {
      return this.startProcessCrashRecovery(recovery, route, control);
    }
    return Promise.resolve(null);
  }

  /** Retry failed routes selected by one explicit health refresh. */
  private async recoverExplicitRouteDemand(
    demand: { scopes?: readonly string[] },
    control?: CodeRequestControl,
  ): Promise<ProcessCrashDemandResult> {
    throwIfCodeRequestInterrupted(control);
    this.retireMissingProjectRoots();
    const scopes = this.processCrashDiagnosticScopes(demand);
    const candidates = this.selectExplicitRouteCandidates(scopes);
    return this.withExplicitRouteAttempts(candidates, control, async (results) => {
      throwIfCodeRequestInterrupted(control);
      for (const result of results) {
        if (result.kind === "process-crash" && result.attempted) {
          this.recoveryRestartEpochs.set(result.candidate.route.key, this.invalidationEpoch);
        }
      }
      this.observeExplicitReadyRoutes(scopes);
      const classified = this.classifyExplicitRouteAttempts(results, scopes);
      return {
        hasSupport: candidates.length > 0,
        requiresFreshEvidence: results.some((result) => result.attempted),
        startupRetry: buildStartupRetryReport(classified.startupResults, this.cwd),
        processCrashRecovery: buildProcessCrashRecoveryReport(classified.processResults, this.cwd),
        failures: classified.failures,
        failedFiles: Array.from(new Set(classified.failedFiles)),
      };
    });
  }

  private classifyExplicitRouteAttempts(
    results: readonly ExplicitRouteAttemptResult[],
    scopes: readonly string[],
  ): {
    startupResults: StartupRetryRouteResult[];
    processResults: ProcessCrashRecoveryRouteResult[];
    failures: string[];
    failedFiles: string[];
  } {
    const classified: {
      startupResults: StartupRetryRouteResult[];
      processResults: ProcessCrashRecoveryRouteResult[];
      failures: string[];
      failedFiles: string[];
    } = {
      startupResults: [],
      processResults: [],
      failures: [],
      failedFiles: [],
    } satisfies {
      startupResults: StartupRetryRouteResult[];
      processResults: ProcessCrashRecoveryRouteResult[];
      failures: string[];
      failedFiles: string[];
    };
    for (const result of results) {
      const outcome = this.classifyExplicitRouteAttempt(result, scopes);
      if (outcome.startupResult) classified.startupResults.push(outcome.startupResult);
      if (outcome.processResult) classified.processResults.push(outcome.processResult);
      if (outcome.failure) classified.failures.push(outcome.failure);
      classified.failedFiles.push(...outcome.failedFiles);
    }
    return classified;
  }

  private classifyExplicitRouteAttempt(
    result: ExplicitRouteAttemptResult,
    scopes: readonly string[],
  ): ExplicitRouteClassification {
    if (!result.attempted) return { failedFiles: [] };
    const recovered = result.client?.status === "running";
    const startup = this.classifyExplicitStartupAttempt(result, recovered);
    if (startup) return startup;
    if (result.kind !== "process-crash") return { failedFiles: [] };
    return this.classifyExplicitProcessAttempt(result, scopes, recovered);
  }

  private classifyExplicitStartupAttempt(
    result: ExplicitRouteAttemptResult,
    recovered: boolean,
  ): ExplicitRouteClassification | null {
    if (result.kind !== "startup" && !(result.kind === "discovery" && !recovered)) {
      return null;
    }
    const { route } = result.candidate;
    return {
      startupResult: {
        name: route.serverName,
        root: route.root,
        outcome: recovered ? "recovered" : "retry-failed",
        ...(recovered || !result.failureMessage ? {} : { failureMessage: result.failureMessage }),
      },
      ...(recovered
        ? {}
        : { failure: this.formatStartupRetryFailure(route, result.failureMessage) }),
      failedFiles: [],
    };
  }

  private classifyExplicitProcessAttempt(
    result: ExplicitRouteAttemptResult,
    scopes: readonly string[],
    recovered: boolean,
  ): ExplicitRouteClassification {
    const { route } = result.candidate;
    const processResult: ProcessCrashRecoveryRouteResult = {
      name: route.serverName,
      root: route.root,
      outcome: recovered ? "recovered" : "recovery-failed",
      ...(!recovered && result.failureMessage ? { failureMessage: result.failureMessage } : {}),
    };
    return {
      processResult,
      ...(recovered
        ? {}
        : {
            failure: this.formatProcessCrashDemandFailure(
              { name: route.serverName, root: route.root, outcome: "recovery-failed" },
              "recovery-failed",
            ),
          }),
      failedFiles: recovered ? [] : this.explicitFailedFiles(result.candidate, scopes),
    };
  }

  private selectExplicitRouteCandidates(scopes: readonly string[]): ExplicitRouteCandidate[] {
    const candidates = new Map<string, ExplicitRouteCandidate>();
    const add = (serverName: string, root: string): void => {
      if (!this.automaticPathPolicy.isEligible(root, "directory")) return;
      const serverConfig = this.config.servers[serverName];
      if (!serverConfig) return;
      const route = { serverName, serverConfig, root, key: clientKey(serverName, root) };
      if (!this.explicitRouteInScope(root, scopes)) return;
      const recovery = this.processCrashRecoveries.get(route.key);
      const startupFailure = this.failedStarts.get(route.key);
      if (this.clients.get(route.key)?.status === "running" && !recovery?.statusReason) {
        candidates.set(route.key, { route });
        return;
      }
      candidates.set(route.key, {
        route,
        ...(recovery ? { processCrashRecovery: recovery } : {}),
        ...(startupFailure ? { startupFailure } : {}),
      });
    };

    const exactFile =
      scopes.length === 1 && this.inspectSourceFile(scopes[0]) === "regular" ? scopes[0] : null;
    const exactRoute = exactFile ? this.resolveFileRoute(exactFile) : null;
    if (exactRoute) {
      add(exactRoute.serverName, exactRoute.root);
      return Array.from(candidates.values());
    }

    const detected = scanProjectCapabilities(
      this.config,
      this.cwd,
      undefined,
      this.automaticPathPolicy,
    );
    for (const entry of detected) {
      rememberKnownRoot(this.knownRoots, entry.name, entry.root);
      add(entry.name, entry.root);
    }
    for (const failure of this.failedStarts.values()) add(failure.serverName, failure.root);
    for (const snapshot of this.snapshotProcessCrashRoutes()) add(snapshot.name, snapshot.root);
    return Array.from(candidates.values()).sort(
      (first, second) =>
        first.route.root.localeCompare(second.route.root) ||
        first.route.serverName.localeCompare(second.route.serverName),
    );
  }

  private explicitRouteInScope(root: string, scopes: readonly string[]): boolean {
    return scopes.some(
      (scope) =>
        projectRoots.isWithinOrEqual(scope, root) || projectRoots.isWithinOrEqual(root, scope),
    );
  }

  private async withExplicitRouteAttempts<T>(
    candidates: readonly ExplicitRouteCandidate[],
    control: CodeRequestControl | undefined,
    callback: (results: ExplicitRouteAttemptResult[]) => Promise<T>,
  ): Promise<T> {
    throwIfCodeRequestInterrupted(control);
    const leased: Array<{ key: string; lease: ExplicitRouteAttemptLease }> = [];
    try {
      const promises = candidates.map((candidate) => {
        throwIfCodeRequestInterrupted(control);
        const key = candidate.route.key;
        const existing = this.explicitRouteAttempts.get(key);
        if (existing) {
          existing.users++;
          leased.push({ key, lease: existing });
          return raceRequestControl(existing.promise, control);
        }
        const promise = this.performExplicitRouteAttempt(candidate);
        const lease: ExplicitRouteAttemptLease = { promise, users: 1, settled: false };
        this.explicitRouteAttempts.set(key, lease);
        void promise
          .finally(() => {
            lease.settled = true;
            if (lease.users === 0 && this.explicitRouteAttempts.get(key) === lease) {
              this.explicitRouteAttempts.delete(key);
            }
          })
          .catch(() => {});
        leased.push({ key, lease });
        return raceRequestControl(promise, control);
      });
      const results = await Promise.all(promises);
      return await callback(results);
    } finally {
      for (const { key, lease } of leased) {
        lease.users--;
        if (lease.users === 0 && lease.settled && this.explicitRouteAttempts.get(key) === lease) {
          this.explicitRouteAttempts.delete(key);
        }
      }
    }
  }

  private async performExplicitRouteAttempt(
    candidate: ExplicitRouteCandidate,
  ): Promise<ExplicitRouteAttemptResult> {
    const { route } = candidate;
    const routeGeneration = this.getRouteRetirementGeneration(route.key);
    const recovery = this.processCrashRecoveries.get(route.key) ?? candidate.processCrashRecovery;
    if (recovery?.statusReason) {
      const client = await this.acquireProcessCrashReplacement(recovery, route, undefined, {
        allowExhausted: true,
      });
      if (this.getRouteRetirementGeneration(route.key) !== routeGeneration) {
        return { candidate, kind: "none", client: null, attempted: false };
      }
      return {
        candidate,
        kind: "process-crash",
        client,
        attempted: true,
        ...(recovery.failureMessage ? { failureMessage: recovery.failureMessage } : {}),
      };
    }

    const existing = this.clients.get(route.key);
    if (existing?.status === "running") {
      return { candidate, kind: "none", client: existing, attempted: false };
    }
    const retryStartup = candidate.startupFailure !== undefined || existing?.status === "error";
    const client = await this.startServerForRoot(route.serverName, route.root, undefined, {
      retryFailedStart: true,
    });
    if (this.getRouteRetirementGeneration(route.key) !== routeGeneration) {
      return { candidate, kind: "none", client: null, attempted: false };
    }
    const failureMessage =
      this.failedStarts.get(route.key)?.failureMessage ?? candidate.startupFailure?.failureMessage;
    return {
      candidate,
      kind: retryStartup ? "startup" : "discovery",
      client,
      attempted: true,
      ...(failureMessage ? { failureMessage } : {}),
    };
  }

  private observeExplicitReadyRoutes(scopes: readonly string[]): void {
    for (const client of this.clients.values()) {
      if (client.status !== "running" || !client.ready) continue;
      if (!this.explicitRouteInScope(client.root, scopes)) continue;
      this.observeExplicitRouteReady(client);
    }
  }

  private observeExplicitRouteReady(client: LspClient): void {
    if (client.status !== "running" || !client.ready) return;
    const key = clientKey(client.name, client.root);
    const recovery = this.processCrashRecoveries.get(key);
    // An in-flight recovery owns its record until it settles; removing it here
    // would make that recovery report cancellation for a live replacement.
    if (recovery && !recovery.pending) {
      recovery.attemptConsumed = false;
      recovery.statusReason = undefined;
      recovery.failureMessage = undefined;
      this.processCrashRecoveries.delete(key);
    }
    this.failedStarts.delete(key);
    this.unavailable.delete(key);
  }

  private explicitFailedFiles(
    candidate: ExplicitRouteCandidate,
    scopes: readonly string[],
  ): string[] {
    const files = candidate.processCrashRecovery?.files ?? [];
    return files.filter(
      (file) =>
        this.isDiagnosticFile(file) &&
        scopes.some((scope) => projectRoots.isWithinOrEqual(scope, file)),
    );
  }

  private formatStartupRetryFailure(route: FileRoute, failureMessage?: string): string {
    const root = (path.relative(this.cwd, route.root) || ".").replaceAll("\\", "/");
    const detail = failureMessage ? `: ${boundProcessCrashFailureMessage(failureMessage)}` : "";
    return `${route.serverName} @ ${root} is unavailable — startup retry failed${detail}; try another explicit health refresh.`;
  }

  /**
   * Recover all crashed routes selected by one evidence-producing operation.
   * Each route keeps its independent attempt budget and shared replacement.
   * Selection uses one immutable route-fact snapshot so scope and retention
   * facts cannot change halfway through the demand.
   */
  private async recoverProcessCrashDemand(
    selectFiles: (snapshot: ProcessCrashRecoverySnapshot) => readonly string[] | null,
    control?: CodeRequestControl,
    options: { skipWhenNoRetainedFile?: boolean } = {},
  ): Promise<ProcessCrashDemandResult> {
    throwIfCodeRequestInterrupted(control);
    this.retireMissingProjectRoots();
    const { immediate, required } = this.selectProcessCrashDemandRoutes(
      this.snapshotProcessCrashRoutes(),
      selectFiles,
      options,
    );
    const hasSelectedSupport = immediate.length > 0 || required.length > 0;
    if (required.length === 0) {
      const failures = immediate
        .filter((entry) => !entry.reportOnly)
        .map((entry) => this.formatProcessCrashDemandFailure(entry.route, entry.route.outcome));
      return {
        hasSupport: hasSelectedSupport,
        requiresFreshEvidence: false,
        startupRetry: emptyStartupRetryReport(),
        processCrashRecovery: buildProcessCrashRecoveryReport(
          immediate.map(({ route }) => route),
          this.cwd,
        ),
        failures,
        failedFiles: Array.from(
          new Set(
            immediate
              .filter((entry) => !entry.reportOnly)
              .flatMap(({ failedFiles }) => failedFiles),
          ),
        ),
      };
    }

    await Promise.all(
      required.map(async ({ snapshot }) => {
        const serverConfig = this.config.servers[snapshot.name];
        if (!serverConfig) return;
        await this.acquireProcessCrashReplacement(
          snapshot.recovery,
          {
            serverName: snapshot.name,
            serverConfig,
            root: snapshot.root,
            key: snapshot.key,
          },
          control,
        );
      }),
    );

    const observedRequired = required.filter(
      ({ snapshot }) => !this.isProcessCrashDemandCancelled(snapshot),
    );
    const failedDemands = observedRequired.filter(
      ({ snapshot }) => snapshot.recovery.statusReason !== undefined,
    );
    const recoveredRoutes = observedRequired.map(
      ({ snapshot }): ProcessCrashRecoveryRouteResult => ({
        name: snapshot.name,
        root: snapshot.root,
        outcome: snapshot.recovery.statusReason === undefined ? "recovered" : "recovery-failed",
        ...(snapshot.recovery.statusReason === undefined || !snapshot.recovery.failureMessage
          ? {}
          : { failureMessage: snapshot.recovery.failureMessage }),
      }),
    );
    const failedImmediate = immediate.filter((entry) => !entry.reportOnly);
    return {
      hasSupport: immediate.length > 0 || observedRequired.length > 0,
      requiresFreshEvidence: observedRequired.length > 0,
      startupRetry: emptyStartupRetryReport(),
      processCrashRecovery: buildProcessCrashRecoveryReport(
        [...immediate.map(({ route }) => route), ...recoveredRoutes],
        this.cwd,
      ),
      failures: [
        ...failedImmediate.map((entry) =>
          this.formatProcessCrashDemandFailure(entry.route, entry.route.outcome),
        ),
        ...failedDemands.map(({ snapshot }) =>
          this.formatProcessCrashDemandFailure(snapshot.recovery, "recovery-failed"),
        ),
      ],
      failedFiles: Array.from(
        new Set([
          ...failedImmediate.flatMap(({ failedFiles }) => failedFiles),
          ...failedDemands.flatMap(({ failedFiles }) => failedFiles),
        ]),
      ),
    };
  }

  private isProcessCrashDemandCancelled(snapshot: ProcessCrashRecoverySnapshot): boolean {
    return (
      snapshot.recovery.statusReason !== undefined &&
      (this.shuttingDown || this.processCrashRecoveries.get(snapshot.key) !== snapshot.recovery)
    );
  }

  private selectProcessCrashDemandRoutes(
    snapshots: readonly ProcessCrashRecoverySnapshot[],
    selectFiles: (snapshot: ProcessCrashRecoverySnapshot) => readonly string[] | null,
    options: { skipWhenNoRetainedFile?: boolean },
  ): ProcessCrashDemandSelection {
    const immediate: ImmediateProcessCrashDemand[] = [];
    const required: RequiredProcessCrashDemand[] = [];

    for (const snapshot of snapshots) {
      const failedFiles = selectFiles(snapshot);
      if (failedFiles === null) continue;

      const exhausted = snapshot.statusReason === "process-crash-recovery-exhausted";
      const noRetainedFile = failedFiles.length === 0;
      if (exhausted) {
        immediate.push({
          route: {
            name: snapshot.name,
            root: snapshot.root,
            outcome: "recovery-exhausted",
          },
          failedFiles,
          reportOnly: options.skipWhenNoRetainedFile === true && noRetainedFile,
        });
        continue;
      }
      if (
        options.skipWhenNoRetainedFile === true &&
        noRetainedFile &&
        snapshot.statusReason === "process-crashed"
      ) {
        immediate.push({
          route: {
            name: snapshot.name,
            root: snapshot.root,
            outcome: "skipped-no-retained-file",
          },
          failedFiles,
          reportOnly: true,
        });
        continue;
      }
      required.push({ snapshot, failedFiles });
    }
    return { immediate, required };
  }

  private snapshotProcessCrashRoutes(): ProcessCrashRecoverySnapshot[] {
    return Array.from(this.processCrashRecoveries.entries()).flatMap(([key, recovery]) => {
      if (recovery.statusReason === undefined) return [];
      return [
        {
          key,
          recovery,
          failedClient: recovery.failedClient,
          name: recovery.failedClient.name,
          root: recovery.failedClient.root,
          statusReason: recovery.statusReason,
          files: [...recovery.files],
        },
      ];
    });
  }

  private formatProcessCrashDemandFailure(
    recovery: ProcessCrashRecoveryState | ProcessCrashRecoveryRouteResult,
    outcome?: ProcessCrashRecoveryRouteResult["outcome"],
  ): string {
    const isRouteResult = "outcome" in recovery;
    const name = isRouteResult ? recovery.name : recovery.failedClient.name;
    const root = isRouteResult
      ? recovery.root
      : (path.relative(this.cwd, recovery.failedClient.root) || ".").replaceAll("\\", "/");
    const routeOutcome =
      outcome ??
      (isRouteResult
        ? recovery.outcome
        : recovery.statusReason === "process-crash-recovery-exhausted"
          ? "recovery-exhausted"
          : "recovery-failed");
    const reason =
      routeOutcome === "recovery-exhausted"
        ? "process recovery exhausted; try another explicit health refresh"
        : "process recovery failed; try another explicit health refresh";
    return `${name} @ ${root} is unavailable — ${reason}.`;
  }

  private startProcessCrashRecovery(
    recovery: ProcessCrashRecoveryState,
    route: FileRoute,
    control?: CodeRequestControl,
  ): Promise<LspClient | null> {
    throwIfCodeRequestInterrupted(control);
    recovery.attemptConsumed = true;
    recovery.statusReason = "process-crash-recovery-pending";
    recovery.attemptStartedAt = Date.now();
    const pending = this.performProcessCrashRecovery(recovery, route);
    recovery.pending = pending;
    // A cancelled caller may be the only current waiter. Keep the shared
    // replacement promise observed until it settles without adopting that
    // caller's cancellation or deadline.
    pending.catch(() => {});
    this.recordProcessCrashRecoveryEvent(
      route.serverName,
      route.root,
      "attempt",
      recovery.attemptStartedAt,
    );
    this.publishLifecycle("recovery");
    return raceRequestControl(pending, control);
  }

  private async performProcessCrashRecovery(
    recovery: ProcessCrashRecoveryState,
    route: FileRoute,
  ): Promise<LspClient | null> {
    const key = route.key;
    const attemptStartedAt = recovery.attemptStartedAt;

    try {
      // A process-error event can leave the child alive. Stop the old tree
      // before installing its replacement, but retain its captured evidence.
      await recovery.failedClient.forceKill().catch(() => {});
      if (this.isProcessCrashRecoveryCancelled(recovery, key)) {
        this.recordProcessCrashRecoveryEvent(
          route.serverName,
          route.root,
          "cancelled",
          attemptStartedAt,
        );
        return null;
      }

      const replacement = this.installProcessCrashReplacement(recovery, route);
      const started = await this.startProcessCrashReplacement(recovery, route, replacement);
      if (!started) return null;

      // A replacement can crash after initialize and before this operation
      // resumes. Its lifecycle callback has already exhausted the route.
      if (
        started.status !== "running" ||
        recovery.statusReason === "process-crash-recovery-exhausted"
      ) {
        return null;
      }

      this.unavailable.delete(key);
      recovery.statusReason = undefined;
      recovery.failureMessage = undefined;
      this.publishLifecycle("recovery");
      await this.restoreTrackedDocuments(started, recovery.files);
      if (
        this.isProcessCrashRecoveryCancelled(recovery, key) ||
        this.clients.get(key) !== started ||
        started.status !== "running"
      )
        return null;
      this.recordProcessCrashRecoveryEvent(
        route.serverName,
        route.root,
        "success",
        attemptStartedAt,
      );
      return started;
    } finally {
      if (this.processCrashRecoveries.get(key) === recovery) recovery.pending = null;
    }
  }

  private isProcessCrashRecoveryCancelled(
    recovery: ProcessCrashRecoveryState,
    key: string,
  ): boolean {
    return this.shuttingDown || this.processCrashRecoveries.get(key) !== recovery;
  }

  private installProcessCrashReplacement(
    recovery: ProcessCrashRecoveryState,
    route: FileRoute,
  ): LspClient {
    const key = route.key;
    if (this.clients.get(key) === recovery.failedClient) this.clients.delete(key);
    this.clearWarmedWorkspaceSymbolFiles(route.serverName, route.root);
    this.clearWarmedSemanticProjects(route.serverName, route.root);
    this.clearPendingWarmProbes(route.serverName, route.root);

    const replacement = this.createClient(route.serverName, route.serverConfig, route.root, key);
    this.clients.set(key, replacement);
    rememberKnownRoot(this.knownRoots, route.serverName, route.root);
    return replacement;
  }

  private async startProcessCrashReplacement(
    recovery: ProcessCrashRecoveryState,
    route: FileRoute,
    replacement: LspClient,
  ): Promise<LspClient | null> {
    try {
      // LspClient's initialize request already has the 30-second transport
      // bound. Do not apply the 5-second diagnostic-restart bound here.
      await replacement.start();
    } catch (error) {
      if (this.isProcessCrashRecoveryCancelled(recovery, route.key)) {
        await replacement.forceKill().catch(() => {});
        this.recordProcessCrashRecoveryEvent(
          route.serverName,
          route.root,
          "cancelled",
          recovery.attemptStartedAt,
        );
        return null;
      }
      if (recovery.statusReason !== "process-crash-recovery-exhausted") {
        this.markProcessCrashRecoveryFailed(recovery, route.key, replacement, error);
        this.recordProcessCrashRecoveryEvent(
          route.serverName,
          route.root,
          "failure",
          recovery.attemptStartedAt,
        );
      }
      return null;
    }

    if (
      this.isProcessCrashRecoveryCancelled(recovery, route.key) ||
      this.clients.get(route.key) !== replacement
    ) {
      await replacement.forceKill().catch(() => {});
      this.recordProcessCrashRecoveryEvent(
        route.serverName,
        route.root,
        "cancelled",
        recovery.attemptStartedAt,
      );
      return null;
    }
    return replacement;
  }

  /** Restore route documents from disk and retain failed-document evidence. */
  private async restoreTrackedDocuments(
    client: LspClient,
    files: readonly string[],
  ): Promise<void> {
    const key = clientKey(client.name, client.root);
    const isCurrent = () => !this.shuttingDown && this.clients.get(key) === client;
    for (const filePath of files) {
      if (!isCurrent()) return;
      await client.restoreDocument(filePath, () => fs.readFileSync(filePath, "utf-8"), isCurrent);
    }
  }

  private markProcessCrashRecoveryFailed(
    recovery: ProcessCrashRecoveryState,
    key: string,
    replacement: LspClient,
    error: unknown,
  ): void {
    recovery.statusReason = "process-crash-recovery-exhausted";
    recovery.failureMessage =
      error instanceof Error && error.message
        ? boundProcessCrashFailureMessage(error.message)
        : undefined;
    this.unavailable.set(key, "start-failed");
    if (this.clients.get(key) === replacement) this.clients.delete(key);
    // A failed initialize may still leave a child process alive. The
    // replacement is no longer owned by the manager before it is terminated.
    void replacement.forceKill().catch(() => {});
    this.publishLifecycle("recovery");
  }

  private recordProcessCrashRecoveryEvent(
    serverName: string,
    root: string,
    outcome: ProcessCrashRecoveryTelemetryOutcome,
    startedAt?: number,
  ): void {
    try {
      recordDebugEvent({
        source: "lsp",
        level: outcome === "failure" || outcome === "exhausted" ? "warning" : "info",
        category: "runtime.recovery",
        message: `LSP process-crash recovery ${outcome}`,
        cwd: boundCwd(this.cwd),
        data: {
          reason: "process-crash",
          outcome,
          server: truncateIdentity(serverName),
          root: truncateIdentity(root),
          elapsedMs: startedAt === undefined ? 0 : Math.max(0, Date.now() - startedAt),
        },
      });
    } catch {
      // Recovery telemetry must never change route behavior.
    }
  }

  private publishLifecycle(kind: ManagerLifecycleTransitionKind): void {
    if (!this.onLifecycleTransition) return;
    const projectServers = this.getKnownProjectServers([]);
    const semanticReady = projectServers.some(
      (server) => server.status === "running" && server.ready,
    );
    try {
      this.onLifecycleTransition({ kind, semanticReady, projectServers });
    } catch {
      // Runtime lifecycle consumers must not alter manager behavior.
    }
  }

  /** Record a root-aware selection/command failure without starting a client. */
  private recordUnavailableLaunch(route: FileRoute): boolean {
    const { serverName, serverConfig, root, key } = route;
    const launch = inspectTypeScriptLaunch(serverName, serverConfig, root);
    const command = launch.command;
    if (!launch.failureMessage && commandExists(command)) return false;
    this.unavailable.set(key, launch.failureMessage ? "start-failed" : "missing-command");
    this.failedStarts.set(key, {
      serverName,
      root,
      failureMessage:
        launch.failureMessage ?? `Configured server command is not available: ${command}`,
    });
    return true;
  }

  /**
   * Perform the actual server start — extracted so the public method can
   * deduplicate via pendingStarts without wrapping the entire body.
   */
  private async performStart(route: FileRoute, routeGeneration: number): Promise<LspClient | null> {
    const { serverName, serverConfig, root, key } = route;
    // Client.start resolves again at actual spawn time, including every retry.
    if (this.recordUnavailableLaunch(route)) {
      // No client lifecycle runs for an unlaunchable route; publish its new status here.
      this.publishLifecycle("startup");
      return null;
    }

    // Spawn new client
    const client = this.createClient(serverName, serverConfig, root, key);
    this.clearWarmedWorkspaceSymbolFiles(serverName, root);
    this.clearWarmedSemanticProjects(serverName, root);
    this.clearPendingWarmProbes(serverName, root);
    this.clients.set(key, client);
    rememberKnownRoot(this.knownRoots, serverName, root);
    try {
      await client.start();
      if (!this.ownsCurrentStart(key, routeGeneration, client)) {
        await client.forceKill().catch(() => {});
        if (this.clients.get(key) === client) this.clients.delete(key);
        return null;
      }
      this.unavailable.delete(key);
      this.failedStarts.delete(key);
      return client;
    } catch (error) {
      if (!this.ownsCurrentStart(key, routeGeneration, client)) {
        await client.forceKill().catch(() => {});
        if (this.clients.get(key) === client) this.clients.delete(key);
        return null;
      }
      this.unavailable.set(key, "start-failed");
      this.failedStarts.set(key, {
        serverName,
        root,
        ...(error instanceof Error && error.message ? { failureMessage: error.message } : {}),
      });
      if (this.clients.get(key) === client) this.clients.delete(key);
      this.publishLifecycle("startup");
      return null;
    }
  }

  /** Resolve a file to its configured server and workspace-specific client key. */
  private resolveFileRoute(filePath: string): FileRoute | null {
    const resolvedPath = resolveSessionPath(this.cwd, filePath);
    const match = getServerForFile(this.config, resolvedPath);
    if (!match) return null;
    const [serverName, serverConfig] = match;
    const root = resolveRootForFile(resolvedPath, serverName, serverConfig.rootMarkers, {
      knownRoots: this.knownRoots,
      cwd: this.cwd,
    });
    return { serverName, serverConfig, root, key: clientKey(serverName, root) };
  }

  /** Find an already-started client for a file without spawning a new server. */
  private getExistingClientForFile(filePath: string): LspClient | null {
    const route = this.resolveFileRoute(filePath);
    return route ? (this.clients.get(route.key) ?? null) : null;
  }

  /**
   * Restart the clients that own the supplied file paths, if any are active.
   *
   * Each route restarts at most once per invalidation generation. Pass
   * `pushOnly` to restrict restarts to clients without pull diagnostics.
   * The loop observes request cancellation between route restarts.
   */
  async restartClientsForFiles(
    filePaths: string[],
    options?: { pushOnly?: boolean; control?: CodeRequestControl },
  ): Promise<ClientRestartResult[]> {
    const restarted: ClientRestartResult[] = [];
    const seen = new Set<string>();

    for (const filePath of filePaths) {
      const candidate = this.getRestartCandidate(filePath, options?.pushOnly === true, seen);
      if (!candidate) continue;
      const { client, key } = candidate;

      // Observe cancellation between route restarts so a cancelled pass does
      // not keep restarting further clients.
      throwIfCodeRequestInterrupted(options?.control);
      const restartPromise = this.pendingRestarts.get(key) ?? this.startSharedRestart(client, key);
      const result = await raceRequestControl(restartPromise, options?.control);
      restarted.push({ key, serverName: client.name, ...result });
    }

    return restarted;
  }

  private startSharedRestart(
    client: LspClient,
    key: string,
  ): Promise<{ files: string[]; restarted: boolean }> {
    const restartEpoch = this.invalidationEpoch;
    const routeGeneration = this.getRouteRetirementGeneration(key);
    const restartPromise = this.restartClient(client).then((result) => {
      if (this.getRouteRetirementGeneration(key) === routeGeneration) {
        this.recoveryRestartEpochs.set(key, restartEpoch);
      }
      return result;
    });
    this.pendingRestarts.set(key, restartPromise);
    void restartPromise
      .finally(() => {
        if (this.pendingRestarts.get(key) === restartPromise) this.pendingRestarts.delete(key);
      })
      .catch(() => {});
    return restartPromise;
  }

  private getRestartCandidate(
    filePath: string,
    pushOnly: boolean,
    seen: Set<string>,
  ): { client: LspClient; key: string } | null {
    const client = this.getExistingClientForFile(filePath);
    if (!client || (pushOnly && client.hasDiagnosticRequestAdapter)) return null;

    const key = clientKey(client.name, client.root);
    if (this.processCrashRecoveries.get(key)?.pending || seen.has(key)) return null;
    seen.add(key);
    if (this.recoveryRestartEpochs.get(key) === this.invalidationEpoch) return null;
    return { client, key };
  }

  private async restartClient(client: LspClient): Promise<{ files: string[]; restarted: boolean }> {
    const key = clientKey(client.name, client.root);
    const serverConfig = this.config.servers[client.name];
    if (!serverConfig || this.clients.get(key) !== client) {
      return { files: [], restarted: false };
    }

    const openFiles = client.openFiles;
    const trackedDiagnosticFiles = client
      .getDiagnosticSnapshot()
      .documents.map((document) => uriToFile(document.uri));
    const files = [...new Set([...openFiles, ...trackedDiagnosticFiles])];
    // Before the shutdown wait: a running pass would start a client for its next file.
    this.abortBackgroundWorkspaceSymbolWarmup(key);
    try {
      await client.shutdown();
    } catch {
      // Ignore shutdown failures when forcing a restart.
    }

    if (this.clients.get(key) !== client) return { files, restarted: false };
    this.clients.delete(key);
    this.unavailable.delete(key);
    this.clearWarmedWorkspaceSymbolFiles(client.name, client.root);
    this.clearWarmedSemanticProjects(client.name, client.root);
    this.clearPendingWarmProbes(client.name, client.root);

    const replacement = this.createClient(client.name, serverConfig, client.root, key);
    this.clients.set(key, replacement);
    rememberKnownRoot(this.knownRoots, client.name, client.root);

    try {
      await withTimeout(
        replacement.start(),
        RECOVERY_CLIENT_STARTUP_BOUND_MS,
        "replacement client startup bound exceeded",
      );
      if (this.clients.get(key) !== replacement || this.shuttingDown) {
        void replacement.forceKill().catch(() => {});
        return { files, restarted: false };
      }
      await this.restoreTrackedDocuments(replacement, files);
      if (
        this.clients.get(key) !== replacement ||
        this.shuttingDown ||
        replacement.status !== "running"
      ) {
        void replacement.forceKill().catch(() => {});
        return { files, restarted: false };
      }
      this.clearUnconsumedProcessCrashState(key, client);
      return { files, restarted: true };
    } catch {
      if (this.clients.get(key) === replacement) {
        this.clients.delete(key);
        this.unavailable.set(key, "start-failed");
      }
      // A bound-exceeded start may have spawned a live process; terminate
      // the tree so the orphan cannot outlive the failed restart.
      void replacement.forceKill().catch(() => {});
      return { files, restarted: false };
    }
  }

  private clearUnconsumedProcessCrashState(key: string, failedClient: LspClient): void {
    const recovery = this.processCrashRecoveries.get(key);
    if (recovery?.failedClient !== failedClient || recovery.attemptConsumed) return;
    this.processCrashRecoveries.delete(key);
    this.publishLifecycle("recovery");
  }

  getProjectServerInfo(serverName: string, root: string, fileTypes: string[]): ProjectServerInfo {
    const key = clientKey(serverName, root);
    const client = this.clients.get(key);
    const config = this.config.servers[serverName];
    const selection: Pick<DetectedProjectServer, "typescript" | "failureMessage"> =
      client?.status === "running"
        ? { typescript: client.typescriptSelection }
        : config
          ? inspectTypeScriptLaunch(serverName, config, root)
          : {};
    return buildProjectServerInfo(
      {
        ...selection,
        failureMessage:
          this.failedStarts.get(key)?.failureMessage ??
          this.processCrashRecoveries.get(key)?.failureMessage ??
          selection.failureMessage,
        serverName,
        root,
        fileTypes,
        client: this.clients.get(key),
        unavailableReason: this.getUnavailableReason(key, serverName, root) ?? undefined,
        statusReason: this.processCrashRecoveries.get(key)?.statusReason,
        loadingProjects: this.backgroundWorkspaceSymbolWarmups.get(key)?.loading === true,
        includeOpenFile: (file) => this.isAutomaticScopePath(file),
      },
      this.cwd,
    );
  }
  getKnownProjectServers(detected: DetectedProjectServer[]): ProjectServerInfo[] {
    const known = new Map<string, DetectedProjectServer>();
    for (const entry of detected) {
      if (!this.automaticPathPolicy.isEligible(entry.root, "directory")) continue;
      known.set(clientKey(entry.name, entry.root), entry);
    }
    for (const client of this.clients.values()) {
      const key = clientKey(client.name, client.root);
      if (known.has(key)) continue;
      known.set(key, {
        name: client.name,
        root: client.root,
        fileTypes: [...(this.config.servers[client.name]?.fileTypes ?? [])],
      });
    }
    // Keep an initial-start failure visible after its failed client is
    // removed from the active client pool.
    for (const failure of this.failedStarts.values()) {
      const key = clientKey(failure.serverName, failure.root);
      if (known.has(key)) continue;
      known.set(key, {
        name: failure.serverName,
        root: failure.root,
        fileTypes: [...(this.config.servers[failure.serverName]?.fileTypes ?? [])],
      });
    }
    // Keep an exhausted recovery route visible after its failed replacement
    // is removed from the active client pool.
    for (const recovery of this.processCrashRecoveries.values()) {
      const name = recovery.failedClient.name;
      const root = recovery.failedClient.root;
      const key = clientKey(name, root);
      if (known.has(key)) continue;
      known.set(key, {
        name,
        root,
        fileTypes: [...(this.config.servers[name]?.fileTypes ?? [])],
      });
    }
    return Array.from(known.values())
      .map((entry) => this.getProjectServerInfo(entry.name, entry.root, entry.fileTypes))
      .sort(
        (a, b) =>
          a.root.localeCompare(b.root) ||
          a.name.localeCompare(b.name) ||
          a.status.localeCompare(b.status),
      );
  }

  /** Wait until the client that owns a file is query-ready, then run a light warm-up probe. */
  async waitUntilFileReady(
    filePath: string,
    control?: CodeRequestControl,
    options: { retryFailedRoute?: boolean } & FileReadinessCallbacks = {},
  ): Promise<FileReadinessResult> {
    throwIfCodeRequestInterrupted(control);
    const resolvedPath = resolveSessionPath(this.cwd, filePath);
    if (options.retryFailedRoute) {
      this.retireMissingProjectRoots();
      const route = this.resolveFileRoute(resolvedPath);
      // Exact-file demand, including refresh, bypasses automatic discovery exclusions.
      // Keep the original route identity for document synchronization and bounded retries.
      if (!route) {
        return {
          client: null,
          processCrashRecovery: emptyProcessCrashRecoveryReport(),
          startupRetry: emptyStartupRetryReport(),
        };
      }
      const candidates: ExplicitRouteCandidate[] = [
        {
          route,
          ...(this.processCrashRecoveries.get(route.key)
            ? { processCrashRecovery: this.processCrashRecoveries.get(route.key) }
            : {}),
          ...(this.failedStarts.get(route.key)
            ? { startupFailure: this.failedStarts.get(route.key) }
            : {}),
        },
      ];
      return this.withExplicitRouteAttempts(candidates, control, (results) =>
        this.completeExplicitFileReadiness(resolvedPath, control, options, results[0]),
      );
    }
    return this.waitUntilFileReadyInternal(resolvedPath, control, options.onProcessCrashRecovery);
  }

  private async completeExplicitFileReadiness(
    resolvedPath: string,
    control: CodeRequestControl | undefined,
    callbacks: FileReadinessCallbacks,
    result: ExplicitRouteAttemptResult | undefined,
  ): Promise<FileReadinessResult> {
    const startupRetry = result
      ? this.buildExplicitFileStartupReport(result)
      : emptyStartupRetryReport();
    if (startupRetry.entries.length > 0) callbacks.onStartupRetry?.(startupRetry);
    let readiness: FileReadinessResult;
    try {
      readiness = await this.waitUntilFileReadyInternal(
        resolvedPath,
        control,
        callbacks.onProcessCrashRecovery,
      );
    } catch (error) {
      if (result?.kind !== "process-crash" || isCodeRequestInterruption(error, control)) {
        throw error;
      }
      const processCrashRecovery = this.buildExplicitFileProcessCrashReport(result, null, error);
      callbacks.onProcessCrashRecovery?.(processCrashRecovery);
      return {
        client: null,
        processCrashRecovery,
        startupRetry,
      };
    }
    if (!result) return readiness;
    if (readiness.client?.ready) this.observeExplicitRouteReady(readiness.client);
    const processCrashRecovery =
      result.kind === "process-crash"
        ? this.mergeExplicitFileProcessCrashReports(
            this.buildExplicitFileProcessCrashReport(result, readiness.client),
            readiness.processCrashRecovery,
          )
        : readiness.processCrashRecovery;
    if (processCrashRecovery.entries.length > 0) {
      callbacks.onProcessCrashRecovery?.(processCrashRecovery);
    }
    return {
      client: readiness.client,
      processCrashRecovery,
      startupRetry,
    };
  }

  private mergeExplicitFileProcessCrashReports(
    explicit: ProcessCrashRecoveryReport,
    observed: ProcessCrashRecoveryReport,
  ): ProcessCrashRecoveryReport {
    if (observed.failedRoutes === 0) return explicit;
    const observedFailure = observed.entries.find(
      (entry) => entry.outcome === "recovery-failed" && entry.failureMessage,
    );
    if (!observedFailure?.failureMessage) return explicit;
    return {
      ...explicit,
      entries: explicit.entries.map((entry) =>
        entry.name === observedFailure.name && entry.root === observedFailure.root
          ? { ...entry, failureMessage: observedFailure.failureMessage }
          : entry,
      ),
    };
  }

  private buildExplicitFileStartupReport(result: ExplicitRouteAttemptResult): StartupRetryReport {
    return result.kind === "startup" || (result.kind === "discovery" && !result.client)
      ? this.buildExplicitFileStartupRetryReport(result)
      : emptyStartupRetryReport();
  }

  private async waitUntilFileReadyInternal(
    resolvedPath: string,
    control: CodeRequestControl | undefined,
    onProcessCrashRecovery?: (report: ProcessCrashRecoveryReport) => void,
  ): Promise<FileReadinessResult> {
    const route = this.resolveFileRoute(resolvedPath);
    const recovery = route ? this.processCrashRecoveries.get(route.key) : undefined;
    const statusAtStart = recovery?.statusReason;
    const processCrashRecoveryRequested = statusAtStart !== undefined;
    const client = await this.getClientForFile(resolvedPath, {
      recoverProcessCrash: true,
      control,
    });
    const processCrashRecovery = this.buildFileProcessCrashRecoveryReport(
      route,
      recovery,
      statusAtStart,
      client,
    );
    if (processCrashRecoveryRequested) onProcessCrashRecovery?.(processCrashRecovery);
    if (!client) {
      return {
        client: null,
        processCrashRecovery,
        startupRetry: emptyStartupRetryReport(),
      };
    }
    try {
      await client.getReady(control);
      await this.warmSemanticProject(client, resolvedPath, true, control);
      throwIfCodeRequestInterrupted(control);
    } catch (error) {
      const failedRecovery = this.buildFileProcessCrashFailureReport(
        route,
        recovery,
        statusAtStart,
        error,
      );
      if (failedRecovery) {
        onProcessCrashRecovery?.(failedRecovery);
        return {
          client: null,
          processCrashRecovery: failedRecovery,
          startupRetry: emptyStartupRetryReport(),
        };
      }
      throw error;
    }
    return {
      client,
      processCrashRecovery,
      startupRetry: emptyStartupRetryReport(),
    };
  }

  private buildExplicitFileStartupRetryReport(
    result: ExplicitRouteAttemptResult,
  ): StartupRetryReport {
    const recovered = result.client?.status === "running";
    return buildStartupRetryReport(
      [
        {
          name: result.candidate.route.serverName,
          root: result.candidate.route.root,
          outcome: recovered ? "recovered" : "retry-failed",
          ...(recovered || !result.failureMessage ? {} : { failureMessage: result.failureMessage }),
        },
      ],
      this.cwd,
    );
  }

  private buildExplicitFileProcessCrashReport(
    result: ExplicitRouteAttemptResult,
    client: LspClient | null,
    failure?: unknown,
  ): ProcessCrashRecoveryReport {
    const failureMessage =
      failure instanceof Error && failure.message
        ? boundProcessCrashFailureMessage(failure.message)
        : result.failureMessage;
    return buildProcessCrashRecoveryReport(
      [
        {
          name: result.candidate.route.serverName,
          root: result.candidate.route.root,
          outcome: client?.status === "running" ? "recovered" : "recovery-failed",
          ...(!client?.status || client.status !== "running"
            ? failureMessage
              ? { failureMessage }
              : {}
            : {}),
        },
      ],
      this.cwd,
    );
  }

  private buildFileProcessCrashRecoveryReport(
    route: FileRoute | null,
    recovery: ProcessCrashRecoveryState | undefined,
    statusAtStart: ProcessCrashRecoveryState["statusReason"],
    client: LspClient | null,
  ): ProcessCrashRecoveryReport {
    if (statusAtStart === undefined) return emptyProcessCrashRecoveryReport();
    return buildProcessCrashRecoveryReport(
      [
        {
          name: route?.serverName ?? "unknown",
          root: route?.root ?? this.cwd,
          outcome:
            statusAtStart === "process-crash-recovery-exhausted"
              ? "recovery-exhausted"
              : client
                ? "recovered"
                : "recovery-failed",
          ...(client || !recovery?.failureMessage
            ? {}
            : { failureMessage: recovery.failureMessage }),
        },
      ],
      this.cwd,
    );
  }

  private buildFileProcessCrashFailureReport(
    route: FileRoute | null,
    recovery: ProcessCrashRecoveryState | undefined,
    statusAtStart: ProcessCrashRecoveryState["statusReason"],
    error: unknown,
  ): ProcessCrashRecoveryReport | null {
    if (
      statusAtStart === undefined ||
      statusAtStart === "process-crash-recovery-exhausted" ||
      recovery?.statusReason !== "process-crash-recovery-exhausted"
    ) {
      return null;
    }
    return buildProcessCrashRecoveryReport(
      [
        {
          name: route?.serverName ?? "unknown",
          root: route?.root ?? this.cwd,
          outcome: "recovery-failed",
          ...(error instanceof Error && error.message
            ? { failureMessage: boundProcessCrashFailureMessage(error.message) }
            : recovery.failureMessage
              ? { failureMessage: recovery.failureMessage }
              : {}),
        },
      ],
      this.cwd,
    );
  }

  /**
   * Wait until one started client is query-ready, then warm its project.
   * Returns the number of concrete clients that are ready after the warm-up.
   */
  async waitUntilWorkspaceReady(control?: CodeRequestControl): Promise<number> {
    throwIfCodeRequestInterrupted(control);
    const activeClients = Array.from(this.clients.values()).filter(
      (client) => client.status === "running",
    );
    if (activeClients.length === 0) return 0;

    const alreadyReady = activeClients.find((client) => client.ready);
    const firstReady =
      alreadyReady ??
      (await Promise.any(
        activeClients.map(async (client) => {
          await client.getReady(control);
          if (client.status !== "running" || !client.ready) {
            throw new Error("LSP client did not reach concrete readiness.");
          }
          return client;
        }),
      ).catch(() => null));
    // Promise.any swallows individual rejections, so an interruption that
    // raced the readiness wait must be re-raised before it degrades into a
    // zero-ready outcome.
    throwIfCodeRequestInterrupted(control);
    if (!firstReady) return 0;

    const serverConfig = this.config.servers[firstReady.name];
    if (serverConfig) {
      // Candidates for the best-ranked marker root; later ones replace a probe
      // that lands in an inferred project outside the configured program.
      const targets = findWorkspaceSymbolWarmTargets(
        firstReady.root,
        serverConfig.rootMarkers,
        serverConfig.fileTypes,
        { policy: this.automaticPathPolicy },
      );
      const primaryRoot = targets[0]?.projectRoot;
      const files = targets
        .filter((target) => target.projectRoot === primaryRoot)
        .map((target) => target.file);
      if (files.length > 0) await this.warmSemanticProject(firstReady, files, false, control);
      // The warm-up request can start server indexing after the initial
      // readiness wait resolves. Observe the resulting progress before
      // reporting the workspace as ready.
      await firstReady.getReady(control);
    }

    throwIfCodeRequestInterrupted(control);
    return activeClients.filter((client) => client.status === "running" && client.ready).length;
  }
  async syncFileAndGetDiagnostics(
    filePath: string,
    maxSeverity: number = 1,
    control?: CodeRequestControl,
  ): Promise<CodeQueryResult<Diagnostic[]>> {
    const resolvedPath = resolveSessionPath(this.cwd, filePath);
    const client = await this.getClientForFile(resolvedPath, {
      recoverProcessCrash: true,
      control,
    });
    if (!client) {
      return unavailableCodeQuery(`No LSP client can collect diagnostics for ${resolvedPath}.`);
    }
    try {
      return await syncClientFileAndGetDiagnostics(client, resolvedPath, maxSeverity, {
        control,
        contentIsAuthoritative: false,
      });
    } catch (error) {
      // Cancellation must propagate; a cancelled caller no longer awaits a
      // diagnostic result or the file cleanup side effects.
      if (isCodeRequestInterruption(error, control)) throw error;
      this.closeFile(resolvedPath);
      const detail = error instanceof Error ? error.message : String(error);
      return unavailableCodeQuery(`Diagnostic collection failed for ${resolvedPath}: ${detail}`);
    }
  }
  /**
   * Track a bounded set of automatic source files with shared route starts.
   * Inputs after the first 256 unique paths are ignored.
   */
  async bulkTrackFiles(
    filePaths: readonly string[],
    control?: CodeRequestControl,
  ): Promise<BulkTrackFilesResult> {
    throwIfCodeRequestInterrupted(control);
    const selected = Array.from(
      new Set(filePaths.map((filePath) => resolveSessionPath(this.cwd, filePath))),
    ).slice(0, MAX_BULK_TRACK_FILES);
    if (selected.length === 0) return { outcomes: [] };

    const endTrackedFilesBatch = this.beginTrackedFilesBatch();
    const outcomes = new Array<BulkTrackFileOutcome>(selected.length);
    const workerCount = Math.min(MAX_CONCURRENT_BULK_TRACKS, selected.length);
    let nextIndex = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        throwIfCodeRequestInterrupted(control);
        const index = nextIndex++;
        if (index >= selected.length) return;
        outcomes[index] = await this.trackBulkFile(selected[index], control);
      }
    };
    const workers = Array.from({ length: workerCount }, () => worker());
    try {
      await Promise.all(workers);
      return { outcomes };
    } catch (error) {
      // Let every worker observe cancellation before the batch transition is
      // published. Shared route startup may continue, but no worker may open
      // another document after this caller stops waiting.
      await Promise.allSettled(workers);
      throw error;
    } finally {
      endTrackedFilesBatch();
    }
  }

  /**
   * Hold back `tracked-files` transitions until the returned function runs,
   * then publish one for the whole batch. Opening many files otherwise
   * publishes one transition, and one `runtime.transition` debug event, each.
   */
  private beginTrackedFilesBatch(): () => void {
    this.trackedFilesBatchDepth++;
    return () => {
      this.trackedFilesBatchDepth--;
      if (this.trackedFilesBatchDepth > 0 || !this.trackedFilesBatchChanged) return;
      this.trackedFilesBatchChanged = false;
      if (!this.shuttingDown) this.publishLifecycle("tracked-files");
    };
  }

  private async trackBulkFile(
    filePath: string,
    control?: CodeRequestControl,
  ): Promise<BulkTrackFileOutcome> {
    const resolvedPath = resolveSessionPath(this.cwd, filePath);
    if (!this.isConfiguredAutomaticSourceFile(resolvedPath)) {
      return { file: resolvedPath, kind: "skipped", reason: "not-automatic-source" };
    }
    const fileStatus = this.inspectSourceFile(resolvedPath);
    if (fileStatus !== "regular") {
      if (fileStatus === "missing") {
        return { file: resolvedPath, kind: "skipped", reason: "missing" };
      }
      if (fileStatus === "not-automatic-source") {
        return { file: resolvedPath, kind: "skipped", reason: "not-automatic-source" };
      }
      return {
        file: resolvedPath,
        kind: "unavailable",
        reason: "The source file could not be inspected.",
      };
    }
    if (this.isFileTracked(resolvedPath)) {
      return { file: resolvedPath, kind: "already-tracked" };
    }

    throwIfCodeRequestInterrupted(control);
    // Recheck the automatic source-support rule after the inventory scan. A
    // config, exclusion, or route can change while a refresh is in flight.
    if (!this.isSupportedSourceFile(resolvedPath)) {
      return {
        file: resolvedPath,
        kind: "unavailable",
        reason: "No available LSP route can serve this source file.",
      };
    }

    const client = await this.ensureFileOpen(resolvedPath, { control });
    if (!client) {
      return {
        file: resolvedPath,
        kind: "unavailable",
        reason: "The LSP route could not open this source file.",
      };
    }
    return { file: resolvedPath, kind: "tracked" };
  }

  private isConfiguredAutomaticSourceFile(filePath: string): boolean {
    return this.isAutomaticScopePath(filePath) && getServerForFile(this.config, filePath) !== null;
  }

  private inspectSourceFile(
    filePath: string,
  ): "regular" | "missing" | "not-automatic-source" | "unavailable" {
    try {
      return fs.statSync(filePath).isFile() ? "regular" : "not-automatic-source";
    } catch (error) {
      if (isMissingFileError(error)) return "missing";
      return "unavailable";
    }
  }

  private isFileTracked(filePath: string): boolean {
    return this.getExistingClientForFile(filePath)?.openFiles.includes(filePath) ?? false;
  }

  /** Close a file across any active LSP clients and clear its cached diagnostics. */
  closeFile(filePath: string): void {
    closeFileAcrossClients(this.clients.values(), resolveSessionPath(this.cwd, filePath));
  }
  /**
   * Return tracked files removed from disk since a report last showed them.
   *
   * The read does not consume the removals; call
   * {@link acknowledgeRemovedTrackedFiles} after a report delivered them.
   */
  peekRemovedTrackedFiles(scope: string | null = null): string[] {
    this.pruneMissingFiles();
    return this.removedTrackedFiles.peek(
      scope === null ? null : resolveSessionPath(this.cwd, scope),
    );
  }

  /** Forget removals that a delivered diagnostic report has shown. */
  acknowledgeRemovedTrackedFiles(files: readonly string[]): void {
    this.removedTrackedFiles.acknowledge(files.map((file) => resolveSessionPath(this.cwd, file)));
  }

  /** Remove any missing files from open-document and diagnostic state. */
  pruneMissingFiles(): string[] {
    const removed = pruneMissingFilesFromClients(this.clients.values());
    this.retireMissingProjectRoots();
    return removed;
  }

  /** Remove route-owned state only when filesystem evidence confirms root removal. */
  private retireMissingProjectRoots(): void {
    if (this.shuttingDown) return;
    const routes = new Map<string, { serverName: string; root: string }>();
    const addRoute = (serverName: string, root: string): void => {
      routes.set(clientKey(serverName, root), { serverName, root });
    };

    for (const [serverName, roots] of this.knownRoots) {
      for (const root of roots) addRoute(serverName, root);
    }
    for (const [key, client] of this.clients) {
      if (this.clientGenerations.has(key)) addRoute(client.name, client.root);
    }
    for (const failure of this.failedStarts.values()) {
      addRoute(failure.serverName, failure.root);
    }
    for (const recovery of this.processCrashRecoveries.values()) {
      addRoute(recovery.failedClient.name, recovery.failedClient.root);
    }

    let retired = false;
    for (const [key, route] of routes) {
      if (!this.isMissingProjectRoot(route.root)) continue;
      this.retireProjectRoute(key, route.serverName, route.root);
      retired = true;
    }
    if (retired) this.publishLifecycle("retirement");
  }

  private shouldBlockRetiredRoute(key: string, root: string, retryFailedStart: boolean): boolean {
    if (retryFailedStart) this.retireMissingProjectRoots();
    return this.isRetiredRoute(key, root);
  }

  private ownsCurrentStart(key: string, generation: number, client: LspClient): boolean {
    return (
      !this.shuttingDown &&
      this.getRouteRetirementGeneration(key) === generation &&
      this.clients.get(key) === client
    );
  }

  private isMissingProjectRoot(root: string): boolean {
    try {
      return !fs.statSync(root).isDirectory();
    } catch (error) {
      return isMissingFileError(error);
    }
  }

  private isRetiredRoute(key: string, root: string): boolean {
    if (!this.retiredRoutes.has(key)) return false;
    try {
      if (fs.statSync(root).isDirectory()) {
        this.retiredRoutes.delete(key);
        return false;
      }
    } catch {
      // Keep the retirement marker until a directory is confirmed at this path.
    }
    return true;
  }

  private getRouteRetirementGeneration(key: string): number {
    return this.routeRetirementGenerations.get(key) ?? 0;
  }

  private retireProjectRoute(key: string, serverName: string, root: string): void {
    this.routeRetirementGenerations.set(key, this.getRouteRetirementGeneration(key) + 1);
    this.retiredRoutes.add(key);
    // Detach old work from key-based joins. Promise observers still own cleanup.
    // Identity checks keep old finalizers from removing replacement entries.
    this.pendingStarts.delete(key);
    this.explicitRouteAttempts.delete(key);
    this.pendingRestarts.delete(key);
    const roots = this.knownRoots.get(serverName)?.filter((knownRoot) => knownRoot !== root) ?? [];
    if (roots.length > 0) this.knownRoots.set(serverName, roots);
    else this.knownRoots.delete(serverName);

    const client = this.clients.get(key);
    if (client) this.clients.delete(key);
    this.unavailable.delete(key);
    this.failedStarts.delete(key);
    this.processCrashRecoveries.delete(key);
    this.recoveryRestartEpochs.delete(key);
    this.clearWarmedWorkspaceSymbolFiles(serverName, root);
    this.clearWarmedSemanticProjects(serverName, root);
    this.clearPendingWarmProbes(serverName, root);

    if (client) {
      const shutdown = this.shutdownRetiredClient(client);
      this.retiredClientShutdowns.add(shutdown);
      void shutdown.finally(() => this.retiredClientShutdowns.delete(shutdown)).catch(() => {});
    }
  }

  private async shutdownRetiredClient(client: LspClient): Promise<void> {
    try {
      await client.shutdown();
    } catch {
      try {
        await client.forceKill();
      } catch {
        // Retired-route cleanup is best-effort.
      }
    }
    client.dispose();
  }
  /** Re-sync all open documents across active clients and return exact evidence coverage. */
  async refreshOpenDiagnostics(
    options?: { maxWaitMs?: number; quietMs?: number } & CodeRequestControl,
  ): Promise<DiagnosticEvidenceSummary> {
    const summary = await refreshOpenDiagnosticsForClients(this.clients.values(), options);
    return this.toWorkspaceDiagnosticEvidence(summary.documents);
  }

  /** Clear cached pull-diagnostic result IDs across all clients. */
  clearAllPullResultIds(): void {
    for (const client of this.clients.values()) {
      client.clearPullResultIds();
    }
  }

  /** Notify running clients about watched workspace file changes. */
  notifyWorkspaceFileChanges(changes: FileEvent[]): void {
    for (const client of this.clients.values()) {
      client.notifyWorkspaceFileChanges(changes);
    }
  }

  /**
   * Record one workspace invalidation event and forward it to clients.
   *
   * Every call with a non-empty change batch advances the invalidation
   * generation, so a repeated edit to the same file opens a fresh
   * generation. Recovery passes forward changes through
   * {@link notifyWorkspaceFileChanges} and never advance the generation.
   */
  noteWorkspaceChanges(changes: FileEvent[]): void {
    if (changes.length > 0) this.invalidationEpoch++;
    if (invalidateProjectConfigCaches(changes)) {
      this.typeScriptProjectConfigs.clear();
      // A new or changed project config can add a root that was never probed.
      this.warmedWorkspaceSymbolRoutes.clear();
      this.projectConfigGeneration++;
    }
    this.notifyWorkspaceFileChanges(changes);
  }

  /**
   * Synchronize tracked files after successful writes and send requested saves.
   * A Changed write to a source file that change tracking has not seen is
   * reported as Created, because some servers ignore Changed for unknown files.
   */
  noteWorkspaceWrites(changes: FileEvent[]): void {
    if (changes.length === 0) return;
    const tracker = this.workspaceFileChanges;
    this.applyWorkspaceWrites(
      tracker
        ? changes.map((change) =>
            change.type === FileChangeType.Changed
              ? { ...change, type: tracker.noteWrite(uriToFile(change.uri)) }
              : change,
          )
        : changes,
    );
  }

  private applyWorkspaceWrites(changes: FileEvent[]): void {
    this.noteWorkspaceChanges(changes);

    const writtenFiles = [
      ...new Set(
        changes
          .filter((change) => change.type !== FileChangeType.Deleted)
          .map((change) => uriToFile(change.uri)),
      ),
    ];
    for (const client of this.clients.values()) {
      for (const filePath of writtenFiles) client.noteWorkspaceWrite(filePath);
    }
  }

  /** Return per-route diagnostic evidence capability for recovery targeting. */
  getClientDiagnosticRoutes(): Array<{
    key: string;
    hasDiagnosticRequestAdapter: boolean;
    unconfirmedFiles: string[];
    stallSignal: ReturnType<LspClient["getRecoveryStallSignal"]>;
  }> {
    const routes: Array<{
      key: string;
      hasDiagnosticRequestAdapter: boolean;
      unconfirmedFiles: string[];
      stallSignal: ReturnType<LspClient["getRecoveryStallSignal"]>;
    }> = [];
    for (const [key, client] of this.clients) {
      if (client.status !== "running") continue;
      const unconfirmedFiles = client
        .getDiagnosticSnapshot()
        .documents.filter((document) => document.status === "unconfirmed")
        .map((document) => uriToFile(document.uri))
        .filter((file) => this.isDiagnosticFile(file));
      routes.push({
        key,
        hasDiagnosticRequestAdapter: client.hasDiagnosticRequestAdapter,
        unconfirmedFiles,
        stallSignal: client.getRecoveryStallSignal(),
      });
    }
    return routes;
  }

  /** Force a workspace-wide diagnostic recovery pass. */
  async recoverWorkspaceDiagnostics(options?: {
    changes?: FileEvent[];
    restartIfStillStale?: boolean;
    maxWaitMs?: number;
    quietMs?: number;
    /** Evidence from a refresh the caller already completed; skips this pass's own refresh when no watched-file changes apply. */
    initialEvidence?: DiagnosticEvidenceSummary;
    /** Explicit demand to retry crashed and failed routes in scope. */
    processCrashDemand?: { scopes?: readonly string[]; explicit?: boolean };
    control?: CodeRequestControl;
  }): Promise<WorkspaceRecoveryResult> {
    throwIfCodeRequestInterrupted(options?.control);
    this.pruneMissingFiles();
    const processCrashDemand = options?.processCrashDemand;
    const demand = processCrashDemand?.explicit
      ? await this.recoverExplicitRouteDemand(processCrashDemand, options?.control)
      : processCrashDemand
        ? await this.recoverProcessCrashDemand(
            (snapshot) => {
              if (!this.processCrashDiagnosticRouteInScope(snapshot, processCrashDemand)) {
                return null;
              }
              return this.processCrashDiagnosticFiles(snapshot, processCrashDemand);
            },
            options?.control,
            { skipWhenNoRetainedFile: true },
          )
        : {
            hasSupport: false,
            requiresFreshEvidence: false,
            processCrashRecovery: emptyProcessCrashRecoveryReport(),
            startupRetry: emptyStartupRetryReport(),
            failures: [],
            failedFiles: [],
          };
    const recoveryOptions = demand.requiresFreshEvidence
      ? { ...options, initialEvidence: undefined }
      : options;
    const result = await recoverWorkspaceDiagnosticsImpl(this, recoveryOptions);
    if (processCrashDemand?.explicit) {
      throwIfCodeRequestInterrupted(options?.control);
      this.observeExplicitReadyRoutes(this.processCrashDiagnosticScopes(processCrashDemand));
    }
    return this.addProcessCrashDiagnosticEvidence(
      {
        ...result,
        processCrashRecovery: demand.processCrashRecovery,
        startupRetry: demand.startupRetry,
      },
      demand,
    );
  }

  private processCrashDiagnosticRouteInScope(
    snapshot: ProcessCrashRecoverySnapshot,
    demand: { scopes?: readonly string[] },
  ): boolean {
    return this.processCrashDiagnosticScopes(demand).some(
      (scope) =>
        projectRoots.isWithinOrEqual(scope, snapshot.root) ||
        projectRoots.isWithinOrEqual(snapshot.root, scope),
    );
  }

  private processCrashDiagnosticFiles(
    snapshot: ProcessCrashRecoverySnapshot,
    demand: { scopes?: readonly string[] },
  ): string[] {
    const scopes = this.processCrashDiagnosticScopes(demand);
    return snapshot.files.filter(
      (file) =>
        this.isDiagnosticFile(file) &&
        scopes.some((scope) => projectRoots.isWithinOrEqual(scope, file)),
    );
  }

  private processCrashDiagnosticScopes(demand: { scopes?: readonly string[] }): string[] {
    const scopes = demand.scopes?.map((scope) => resolveSessionPath(this.cwd, scope));
    return scopes && scopes.length > 0 ? scopes : [this.cwd];
  }

  private addProcessCrashDiagnosticEvidence(
    result: WorkspaceRecoveryResult,
    demand: ProcessCrashDemandResult,
  ): WorkspaceRecoveryResult {
    if (demand.failures.length === 0) return result;
    const byFile = new Map(
      result.diagnosticEvidence.documents.map((document) => [document.file, document] as const),
    );
    for (const file of demand.failedFiles) {
      const relativeFile = path.relative(this.cwd, file);
      byFile.set(relativeFile, { file: relativeFile, status: "failed" });
    }
    const diagnosticEvidence = summarizeDiagnosticEvidence(Array.from(byFile.values()));
    const diagnosticReport = {
      summary: { ...result.diagnosticReport.summary, current: false, evidence: diagnosticEvidence },
      outstanding: {
        ...result.diagnosticReport.outstanding,
        current: false,
        evidence: diagnosticEvidence,
      },
    };
    return {
      ...result,
      diagnosticEvidence,
      diagnosticReport,
      refreshFailureReason: [result.refreshFailureReason, ...demand.failures]
        .filter(Boolean)
        .join("; "),
    };
  }

  /** Shut down all running LSP servers. */
  async shutdownAll(): Promise<void> {
    this.shuttingDown = true;
    this.workspaceFileChanges?.dispose();
    for (const key of Array.from(this.backgroundWorkspaceSymbolWarmups.keys())) {
      this.abortBackgroundWorkspaceSymbolWarmup(key);
    }
    const clients = Array.from(this.clients.values());
    const shutdowns = clients.map((client) => client.shutdown().catch(() => {}));
    await Promise.all([...shutdowns, ...this.retiredClientShutdowns]);
    this.retiredClientShutdowns.clear();
    this.removedTrackedFiles.clear();
    // Dispose every client so pending or active progress tokens and
    // readiness promises cannot outlive the manager.
    for (const client of clients) client.dispose();
    this.clients.clear();
    this.clientGenerations.clear();
    this.initializedClientGenerations.clear();
    this.handledCrashGenerations.clear();
    this.processCrashRecoveries.clear();
    this.failedStarts.clear();
    this.routeRetirementGenerations.clear();
    this.retiredRoutes.clear();
    this.explicitRouteAttempts.clear();
    this.recoveryRestartEpochs.clear();
    this.unavailable.clear();
    this.knownRoots.clear();
    this.warmedWorkspaceSymbolFiles.clear();
    this.warmedWorkspaceSymbolRoutes.clear();
    this.pendingWorkspaceSymbolRouteWarmups.clear();
    this.warmedSemanticProjects.clear();
    this.pendingWarmProbes.clear();
    this.typeScriptProjectConfigs.clear();
    this.pendingRestarts.clear();
  }
  /** Get status of all servers. */
  getRunningClientCount(): number {
    return Array.from(this.clients.values()).filter((client) => client.status === "running").length;
  }

  /** Get the server names of all running clients, for recovery telemetry. */
  getRunningClientNames(): string[] {
    return Array.from(this.clients.values())
      .filter((client) => client.status === "running")
      .map((client) => client.name);
  }

  /** Check whether a path belongs to the automatic diagnostic evidence scope. */
  isDiagnosticFile(filePath: string): boolean {
    return this.isAutomaticScopePath(filePath);
  }

  getDiagnosticEvidence(): DiagnosticEvidenceSummary {
    return this.getDiagnosticSnapshot().evidence;
  }

  getStatus(): ManagerStatus {
    this.pruneMissingFiles();
    const servers: ServerStatus[] = [];
    for (const [_key, client] of this.clients) {
      servers.push({
        name: client.name,
        status: client.status === "running" ? "running" : "error",
        root: client.root,
        openFiles: client.openFiles.filter((file) => this.isAutomaticScopePath(file)),
      });
    }
    return { servers };
  }
  /** Get configured and active LSP coverage for the current project. */
  getCoverageSummary(): CoverageSummaryEntry[] {
    this.pruneMissingFiles();
    const activeServers = new Map<string, { active: boolean; openFiles: number }>();
    for (const server of this.getStatus().servers) {
      const current = activeServers.get(server.name) ?? { active: false, openFiles: 0 };
      current.active = current.active || server.status === "running";
      current.openFiles += server.openFiles.length;
      activeServers.set(server.name, current);
    }
    return Object.entries(this.config.servers)
      .map(([name, server]) => {
        const activity = activeServers.get(name);
        return {
          name,
          fileTypes: server.fileTypes,
          active: activity?.active ?? false,
          openFiles: activity?.openFiles ?? 0,
        } satisfies CoverageSummaryEntry;
      })
      .sort(
        (a, b) =>
          Number(b.active) - Number(a.active) ||
          b.openFiles - a.openFiles ||
          a.name.localeCompare(b.name),
      );
  }
  /** Get active LSP coverage summarized by running servers with open files. */
  getActiveCoverageSummary(): ActiveCoverageSummaryEntry[] {
    this.pruneMissingFiles();
    const activeServers = new Map<string, Set<string>>();
    for (const server of this.getStatus().servers) {
      if (server.status !== "running" || server.openFiles.length === 0) continue;
      const openFiles = activeServers.get(server.name) ?? new Set<string>();
      for (const file of server.openFiles) {
        const relativeFile = displayRelativeFilePath(file, this.cwd);
        if (!this.isAutomaticScopePath(relativeFile)) continue;
        openFiles.add(relativeFile);
      }
      activeServers.set(server.name, openFiles);
    }
    return Array.from(activeServers.entries())
      .map(([name, openFiles]) => ({
        name,
        openFiles: Array.from(openFiles).sort((left, right) => left.localeCompare(right)),
      }))
      .sort((a, b) => b.openFiles.length - a.openFiles.length || a.name.localeCompare(b.name));
  }
  getCoverageSummaryText(maxServers: number = 2, maxFiles: number = 2): string | null {
    return formatCoverageSummaryText(this.getActiveCoverageSummary(), maxServers, maxFiles);
  }
  getRelevantCoverageSummaryText(
    relevantPaths: string[],
    maxServers: number = 2,
    maxFiles: number = 2,
  ): string | null {
    const normalizedPaths = normalizeRelevantPaths(relevantPaths);
    if (normalizedPaths.length === 0) return null;
    const relevantEntries = this.getActiveCoverageSummary()
      .map((entry) => ({
        ...entry,
        openFiles: entry.openFiles.filter((file) =>
          isPathRelevant(file, normalizedPaths, this.cwd, this.automaticPathPolicy),
        ),
      }))
      .filter((entry) => entry.openFiles.length > 0);
    return formatCoverageSummaryText(relevantEntries, maxServers, maxFiles);
  }
  /**
   * Capture one coherent diagnostic report from the current client snapshots.
   *
   * Summary and detailed projections share the same cache observation so a
   * caller cannot combine entries from one generation with evidence from
   * another.
   */
  getWorkspaceDiagnosticReport(maxSeverity: number = 2): WorkspaceDiagnosticReport {
    this.pruneMissingFiles();
    const snapshots = Array.from(this.clients.values()).map((client) =>
      client.getDiagnosticSnapshot(),
    );
    const evidence = this.toWorkspaceDiagnosticEvidence(
      snapshots.flatMap((snapshot) =>
        snapshot.documents.map((document) => ({
          file: relativeFilePathFromUri(document.uri, this.cwd),
          status: document.status,
          ...(document.reason ? { reason: document.reason } : {}),
        })),
      ),
    );
    const current =
      snapshots.every((snapshot) => snapshot.current) &&
      evidence.documents.every((document) => document.status === "confirmed");
    const fileDiags = new Map<string, { errors: number; warnings: number }>();
    for (const snapshot of snapshots) {
      for (const entry of snapshot.entries) {
        collectDiagnosticSummaryCounts(fileDiags, entry, this.cwd, (file) =>
          this.isAutomaticScopePath(file),
        );
      }
    }

    return {
      summary: {
        entries: Array.from(fileDiags.entries()).map(([file, counts]) => ({ file, ...counts })),
        current,
        evidence,
      },
      outstanding: {
        entries: collectOutstandingDiagnosticsDetailed(
          snapshots.map((snapshot) => snapshot.entries),
          this.cwd,
          (file) => this.isAutomaticScopePath(file),
          maxSeverity,
        ),
        current,
        evidence,
      },
    };
  }

  /** Get a diagnostic summary across all servers and files. */
  getDiagnosticSummary(): DiagnosticSummary[] {
    return this.getDiagnosticSnapshot().entries;
  }
  getDiagnosticSnapshot(): {
    entries: DiagnosticSummary[];
    current: boolean;
    evidence: DiagnosticEvidenceSummary;
  } {
    this.pruneMissingFiles();
    const fileDiags = new Map<string, { errors: number; warnings: number }>();
    const evidenceDocuments: DiagnosticEvidenceDocument[] = [];
    let clientCurrent = true;
    for (const client of this.clients.values()) {
      const snapshot = client.getDiagnosticSnapshot();
      clientCurrent &&= snapshot.current;
      for (const document of snapshot.documents) {
        evidenceDocuments.push({
          file: relativeFilePathFromUri(document.uri, this.cwd),
          status: document.status,
          ...(document.reason ? { reason: document.reason } : {}),
        });
      }
      for (const entry of snapshot.entries) {
        collectDiagnosticSummaryCounts(fileDiags, entry, this.cwd, (file) =>
          this.isAutomaticScopePath(file),
        );
      }
    }
    const evidence = this.toWorkspaceDiagnosticEvidence(evidenceDocuments);
    return {
      entries: Array.from(fileDiags.entries()).map(([file, counts]) => ({ file, ...counts })),
      current:
        clientCurrent && evidence.documents.every((document) => document.status === "confirmed"),
      evidence,
    };
  }
  /** Get outstanding diagnostics at or above the configured inline threshold. */
  getOutstandingDiagnosticSummary(maxSeverity: number = 1): OutstandingDiagnosticSummaryEntry[] {
    return this.getOutstandingDiagnosticSummarySnapshot(maxSeverity).entries;
  }
  getOutstandingDiagnosticSummarySnapshot(maxSeverity: number = 1): {
    entries: OutstandingDiagnosticSummaryEntry[];
    current: boolean;
    evidence: DiagnosticEvidenceSummary;
  } {
    this.pruneMissingFiles();
    const snapshots = Array.from(this.clients.values()).map((client) =>
      client.getDiagnosticSnapshot(),
    );
    const evidence = this.toWorkspaceDiagnosticEvidence(
      collectClientDiagnosticEvidenceDocuments(snapshots, this.cwd),
    );
    const clientCurrent = snapshots.every((snapshot) => snapshot.current);
    return {
      entries: collectOutstandingDiagnosticSummaryEntries(
        snapshots,
        this.cwd,
        (file) => this.isAutomaticScopePath(file),
        maxSeverity,
      ),
      current:
        clientCurrent && evidence.documents.every((document) => document.status === "confirmed"),
      evidence,
    };
  }
  getRelevantOutstandingDiagnosticsSummaryText(
    relevantPaths: string[],
    maxSeverity: number = 1,
    maxFiles: number = 3,
  ): string | null {
    const normalizedPaths = normalizeRelevantPaths(relevantPaths);
    if (normalizedPaths.length === 0) return null;
    return formatOutstandingDiagnosticsSummaryText(
      this.getOutstandingDiagnosticSummary(maxSeverity).filter((entry) =>
        isPathRelevant(entry.file, normalizedPaths, this.cwd, this.automaticPathPolicy),
      ),
      maxFiles,
    );
  }
  getOutstandingDiagnostics(
    maxSeverity: number = 1,
  ): Array<{ file: string; diagnostics: Diagnostic[] }> {
    return this.getOutstandingDiagnosticsSnapshot(maxSeverity).entries;
  }
  getOutstandingDiagnosticsSnapshot(maxSeverity: number = 1): {
    entries: Array<{ file: string; diagnostics: Diagnostic[] }>;
    current: boolean;
    evidence: DiagnosticEvidenceSummary;
  } {
    this.pruneMissingFiles();
    const snapshots = Array.from(this.clients.values()).map((client) =>
      client.getDiagnosticSnapshot(),
    );
    const evidenceDocuments = snapshots.flatMap((snapshot) =>
      snapshot.documents.map((document) => ({
        file: relativeFilePathFromUri(document.uri, this.cwd),
        status: document.status,
        ...(document.reason ? { reason: document.reason } : {}),
      })),
    );
    const evidence = this.toWorkspaceDiagnosticEvidence(evidenceDocuments);
    return {
      entries: collectOutstandingDiagnosticsDetailed(
        snapshots.map((snapshot) => snapshot.entries),
        this.cwd,
        (file) => this.isAutomaticScopePath(file),
        maxSeverity,
      ),
      current:
        snapshots.every((snapshot) => snapshot.current) &&
        evidence.documents.every((document) => document.status === "confirmed"),
      evidence,
    };
  }

  /**
   * Aggregate the tsconfig scope decision for every tracked TypeScript or
   * JavaScript-family file.
   *
   * The recovery telemetry surface uses this to report why tracked files are
   * in or out of scope without re-deriving the scope logic. The returned
   * entry list is bounded; counts are exact.
   */
  getScopeDecisionSummary(): ScopeDecisionSummary {
    this.pruneMissingFiles();
    const accumulator: ScopeDecisionAccumulator = {
      entries: [],
      counts: { included: 0, excluded: 0, noConfig: 0, outOfTree: 0 },
      basisCounts: {},
    };
    let totalFiles = 0;

    for (const client of this.clients.values()) {
      for (const document of client.getDiagnosticSnapshot().documents) {
        const file = relativeFilePathFromUri(document.uri, this.cwd);
        if (!this.isAutomaticScopePath(file) || !isTsconfigApplicableFile(file)) continue;
        totalFiles++;
        accumulateScopeDecision(accumulator, file, getFileScopeDecision(file, this.cwd));
      }
    }

    return {
      caseSensitiveFileNames: getTypeScript().sys.useCaseSensitiveFileNames,
      counts: accumulator.counts,
      basisCounts: accumulator.basisCounts,
      entries: accumulator.entries,
      totalFiles,
    };
  }
  private toWorkspaceDiagnosticEvidence(
    documents: readonly DiagnosticEvidenceDocument[],
  ): DiagnosticEvidenceSummary {
    const byFile = new Map<string, DiagnosticEvidenceDocument>();
    for (const document of documents) {
      const file = path.relative(this.cwd, path.resolve(this.cwd, document.file));
      if (!this.isAutomaticScopePath(file)) continue;
      byFile.set(file, preferEvidenceDocument(byFile.get(file), { ...document, file }));
    }
    return summarizeDiagnosticEvidence(
      Array.from(byFile.values()).sort((a, b) => a.file.localeCompare(b.file)),
    );
  }

  async workspaceSymbol(
    query: string,
    control?: CodeRequestControl,
    scopes?: readonly string[],
  ): Promise<CodeQueryResult<(SymbolInformation | WorkspaceSymbol)[]>> {
    const resolvedScopes = scopes?.map((scope) => resolveSessionPath(this.cwd, scope));
    const routeMatches = (client: LspClient) =>
      this.workspaceSymbolRouteMatchesScopes(client, resolvedScopes);
    if (resolvedScopes && !this.hasWorkspaceSymbolRouteForScopes(resolvedScopes)) {
      return unavailableCodeQuery(
        "No known LSP route intersects the requested workspace-symbol scope.",
      );
    }
    const demand = await this.recoverProcessCrashDemand(
      (snapshot) =>
        snapshot.failedClient.serverCapabilities?.workspaceSymbolProvider &&
        routeMatches(snapshot.failedClient)
          ? []
          : null,
      control,
    );
    const collect = async (clients: Iterable<LspClient>, value: string) => {
      const collection = this.addWorkspaceSymbolDemandEvidence(
        await collectWorkspaceSymbols(
          Array.from(clients).filter((client) => routeMatches(client)),
          value,
          control,
          // A scope equal to the session root narrows nothing, so advising a scope still helps.
          resolvedScopes?.some((scope) => path.resolve(scope) !== path.resolve(this.cwd)) ?? false,
        ),
        demand,
      );
      return this.filterWorkspaceSymbolCollection(collection, resolvedScopes);
    };
    const loadsBefore = this.workspaceSymbolLoadGeneration;
    const initial = await collect(this.clients.values(), query);
    // A pass that opened files while these rows were collected may have loaded projects they miss.
    const initialStale = loadsBefore !== this.workspaceSymbolLoadGeneration;
    // Allowed out-of-scope rows do not show that the server knows the scope yet.
    const hasScopedResult = (collection: WorkspaceSymbolCollection) =>
      collection.hasSupport &&
      collection.results.some(
        (result) =>
          !resolvedScopes?.length ||
          isWithinAnyScope(uriToFile(result.location.uri), resolvedScopes),
      );
    // Rows from a route whose warm-up reached only inferred projects may come
    // from those files alone, so they cannot end the search early.
    const answered = hasScopedResult(initial) && !this.hasInferredOnlyWarmRoute(routeMatches);
    // A route that searches only loaded projects can answer from one project
    // and miss the same name in another, so its rows do not end the search either.
    if (
      !initial.hasSupport ||
      (answered &&
        !initialStale &&
        !this.hasUnconfirmedWorkspaceSymbolRoute(routeMatches, resolvedScopes))
    ) {
      return workspaceSymbolCollectionResult(initial);
    }

    const warmed = await this.warmWorkspaceSymbolProjectsUntilResult({
      findWarmTargets: (root, rootMarkers, fileTypes) =>
        findWorkspaceSymbolWarmTargets(root, rootMarkers, fileTypes, {
          policy: this.automaticPathPolicy,
          scopes: resolvedScopes,
        }),
      getWarmPosition: getWorkspaceSymbolWarmPosition,
      collect,
      hasResult: hasScopedResult,
      routeMatches,
      scopes: resolvedScopes,
      skipFirstResultRoutes: answered,
      initialStale,
      query,
      control,
    });
    let collection = warmed.collection ?? initial;
    if (!warmed.coverageConfirmed) {
      collection = workspaceSymbolCoverageGap(collection, warmed.inferredProbeCount);
    }
    if (warmed.coverageGaps.length > 0) {
      collection = {
        ...collection,
        coverageGap: joinWorkspaceSymbolReasons([collection.coverageGap, ...warmed.coverageGaps]),
      };
    }
    return workspaceSymbolCollectionResult(collection);
  }

  /**
   * Load every project of the routes whose `workspace/symbol` searches only
   * loaded projects, without a query. Runs in the background after startup so
   * the first symbol query finds the projects loaded; a query that arrives
   * during the pass waits for it. Resolves when the pass ends, so startup must
   * not await it. Never rejects.
   */
  async startWorkspaceSymbolWarmup(): Promise<void> {
    const routes = Array.from(this.clients.entries()).filter(
      ([key, client]) =>
        this.warmsEveryWorkspaceSymbolProject(client) &&
        !this.backgroundWorkspaceSymbolWarmups.has(key),
    );
    await Promise.all(
      routes.map(async ([key, client]) => {
        const warmup = { abort: new AbortController(), loading: false };
        this.backgroundWorkspaceSymbolWarmups.set(key, warmup);
        const control = { signal: warmup.abort.signal };
        try {
          await client.getReady(control);
          if (this.clients.get(key) !== client) return;
          warmup.loading = true;
          this.publishLifecycle("readiness");
          await this.warmWorkspaceSymbolProjectsUntilResult({
            findWarmTargets: (root, rootMarkers, fileTypes) =>
              findWorkspaceSymbolWarmTargets(root, rootMarkers, fileTypes, {
                policy: this.automaticPathPolicy,
              }),
            getWarmPosition: getWorkspaceSymbolWarmPosition,
            // No query waits for rows: the pass only loads projects.
            collect: async () => ({
              results: [],
              hasSupport: true,
              completedClientCount: 0,
              failures: [],
            }),
            hasResult: () => false,
            routeMatches: (candidate) => candidate === client,
            skipFirstResultRoutes: true,
            query: "",
            control,
          });
        } catch {
          // The first symbol query runs the pass when the background one fails or is aborted.
        } finally {
          if (this.backgroundWorkspaceSymbolWarmups.get(key) === warmup) {
            this.backgroundWorkspaceSymbolWarmups.delete(key);
            if (warmup.loading && !this.shuttingDown) this.publishLifecycle("readiness");
          }
        }
      }),
    );
  }

  /** True when a matching route has inferred warm-up probes and no other probe. */
  private hasInferredOnlyWarmRoute(routeMatches: (client: LspClient) => boolean): boolean {
    return Array.from(this.clients.values()).some((client) => {
      if (!routeMatches(client)) return false;
      const prefix = `${client.name}:${path.resolve(client.root)}`;
      let inferred = false;
      for (const [key, membership] of this.warmedWorkspaceSymbolFiles) {
        if (key !== prefix && !key.startsWith(`${prefix}${path.sep}`)) continue;
        if (membership !== "inferred") return false;
        inferred = true;
      }
      return inferred;
    });
  }

  private addWorkspaceSymbolDemandEvidence(
    collection: WorkspaceSymbolCollection,
    demand: ProcessCrashDemandResult,
  ): WorkspaceSymbolCollection {
    return {
      ...collection,
      hasSupport: collection.hasSupport || demand.hasSupport,
      failures: [...collection.failures, ...demand.failures],
    };
  }

  private filterWorkspaceSymbolCollection(
    collection: WorkspaceSymbolCollection,
    scopes: readonly string[] | undefined,
  ): WorkspaceSymbolCollection {
    const excludedExamples = new Set(collection.excludedExamples ?? []);
    let excludedCount = 0;
    const results = collection.results.filter((result) => {
      const file = uriToFile(result.location.uri);
      if (this.isWorkspaceSymbolResultAllowed(file, scopes)) return true;
      if (!this.isWorkspaceSymbolExclusionRelevant(file, scopes)) return false;
      excludedCount++;
      const example = displayRelativeFilePath(file, this.cwd);
      if (excludedExamples.size < 5) excludedExamples.add(example);
      return false;
    });
    return {
      ...collection,
      results,
      excludedCount: (collection.excludedCount ?? 0) + excludedCount,
      excludedExamples: [...excludedExamples].slice(0, 5),
    };
  }

  /** Only proven-disjoint exclusions can be omitted from scoped completeness. */
  private isWorkspaceSymbolExclusionRelevant(
    filePath: string,
    scopes: readonly string[] | undefined,
  ): boolean {
    if (!scopes?.length || !path.isAbsolute(filePath)) return true;
    if (scopes.some((scope) => projectRoots.isWithinOrEqual(scope, filePath))) return true;
    try {
      // Observed spellings and physical identities both matter: an excluded
      // alias may point into scope even when its spelling is outside it.
      const physicalFile = fs.realpathSync(filePath);
      return scopes.some((scope) =>
        projectRoots.isWithinOrEqual(fs.realpathSync(scope), physicalFile),
      );
    } catch {
      // Missing, unreadable or otherwise unresolved paths cannot prove absence.
      return true;
    }
  }

  /** Keep explicitly selected excluded scopes inspectable while filtering broad results. */
  private isWorkspaceSymbolResultAllowed(
    filePath: string,
    scopes: readonly string[] | undefined,
  ): boolean {
    if (this.automaticPathPolicy.isEligible(filePath, "file")) return true;
    if (!scopes || scopes.length === 0) return false;

    const resolvedFile = path.resolve(filePath);
    return scopes.some((scope) => {
      const resolvedScope = path.resolve(scope);
      if (resolvedScope === resolvedFile) return true;
      try {
        if (!fs.statSync(resolvedScope).isDirectory()) return false;
      } catch {
        return false;
      }
      return (
        !this.automaticPathPolicy.isEligible(resolvedScope, "directory") &&
        projectRoots.isWithinOrEqual(resolvedScope, resolvedFile)
      );
    });
  }

  private hasWorkspaceSymbolRouteForScopes(scopes: readonly string[]): boolean {
    const clients = [
      ...this.clients.values(),
      ...Array.from(this.processCrashRecoveries.values(), (recovery) => recovery.failedClient),
    ];
    return clients.some((client) => this.workspaceSymbolRouteMatchesScopes(client, scopes));
  }

  private workspaceSymbolRouteMatchesScopes(
    client: LspClient,
    scopes: readonly string[] | undefined,
  ): boolean {
    if (!scopes || scopes.length === 0) return true;
    const key = clientKey(client.name, client.root);
    return scopes.some((scope) => {
      try {
        if (fs.statSync(scope).isFile()) return this.resolveFileRoute(scope)?.key === key;
      } catch {
        return false;
      }
      return (
        projectRoots.isWithinOrEqual(client.root, scope) ||
        projectRoots.isWithinOrEqual(scope, client.root)
      );
    });
  }
  /** Enroll discovered rename documents only after one complete authority check. */
  async enrollRenameDocuments(
    client: LspClient,
    filePaths: readonly string[],
    control?: CodeRequestControl,
  ): Promise<{ kind: "enrolled" } | { kind: "unavailable"; reason: string }> {
    throwIfCodeRequestInterrupted(control);
    const files = [...new Set(filePaths)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const routeKey = clientKey(client.name, client.root);
    if (this.clients.get(routeKey) !== client) {
      return { kind: "unavailable", reason: "The semantic route changed during rename planning." };
    }
    const validationError = validateRenameEnrollmentFiles(
      client,
      files,
      routeKey,
      (file) => this.resolveFileRoute(file)?.key ?? null,
    );
    if (validationError) return { kind: "unavailable", reason: validationError };

    for (const file of files) {
      throwIfCodeRequestInterrupted(control);
      const openedClient = await this.ensureFileOpen(file, {
        recoverProcessCrash: true,
        control,
      });
      if (openedClient !== client) {
        return {
          kind: "unavailable",
          reason: "The semantic route changed during rename enrollment.",
        };
      }
    }
    return { kind: "enrolled" };
  }

  async ensureFileOpen(
    filePath: string,
    options: FileClientRequestOptions = {},
  ): Promise<LspClient | null> {
    const resolvedPath = resolveSessionPath(this.cwd, filePath);
    const client = await this.getClientForFile(resolvedPath, options);
    if (!client) return null;
    try {
      await client.openDocument(
        resolvedPath,
        () => {
          try {
            return fs.readFileSync(resolvedPath, "utf-8");
          } catch (error) {
            this.closeFile(resolvedPath);
            throw error;
          }
        },
        options.control,
        options.protectInputs,
      );
      return client;
    } catch (error) {
      if (isCodeRequestInterruption(error, options.control)) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      this.recordOpenFailureEvent(client.name, resolvedPath, reason, options.control);
      options.onOpenFailure?.(reason);
      return null;
    }
  }

  /**
   * Record a routed client that could not open a file. The caller only sees
   * an unavailable result, so this event is the trace of the cause.
   */
  private recordOpenFailureEvent(
    serverName: string,
    file: string,
    reason: string,
    control?: CodeRequestControl,
  ): void {
    try {
      recordDebugEvent({
        operationId: control?.operationId,
        source: "lsp",
        level: "warning",
        category: "document.open-failed",
        message: "LSP client could not open a document",
        cwd: boundCwd(this.cwd),
        data: {
          server: truncateIdentity(serverName),
          file: truncateIdentity(displayRelativeFilePath(file, this.cwd)),
          reason: truncateIdentity(reason),
        },
      });
    } catch {
      // Telemetry must never change query behavior.
    }
  }

  /**
   * Record one finished all-roots warm-up pass. Per-file probes are `debug`
   * events and are not persisted; this summary is. `requests` holds the
   * completed protocol requests of the pass by method: only an all-roots
   * pass records this summary, so only its probes batch their timings.
   */
  private recordWarmPassEvent(
    serverName: string,
    pass: {
      roots: number;
      loadedRoots: number;
      inferredProbes: number;
      failedProbes: number;
      limited: boolean;
      startedAt: number;
      requestTimings: RequestTimingBatch;
    },
    control?: CodeRequestControl,
  ): void {
    try {
      const { startedAt, requestTimings, ...counts } = pass;
      const requests = requestTimings.snapshot();
      recordDebugEvent({
        operationId: control?.operationId,
        source: "lsp",
        level: "info",
        category: "workspace-symbol.warm-pass",
        message: `Workspace-symbol warm-up loaded ${pass.loadedRoots} of ${pass.roots} project roots`,
        cwd: boundCwd(this.cwd),
        data: {
          server: truncateIdentity(serverName),
          ...counts,
          elapsedMs: Math.max(0, Date.now() - startedAt),
          ...(requests ? { requests } : {}),
        },
      });
    } catch {
      // Telemetry must never change query behavior.
    }
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: warm-up coordinates client/project iteration, targeted semantic nudges, and early-return queries in one place.
  private async warmWorkspaceSymbolProjectsUntilResult(options: {
    findWarmTargets: (
      root: string,
      rootMarkers: string[],
      fileTypes: string[],
    ) => Array<{ projectRoot: string; file: string }>;
    getWarmPosition: (
      symbols: import("../config/types.ts").DocumentSymbol[] | SymbolInformation[] | null,
    ) => import("../config/types.ts").Position | null;
    collect: (clients: Iterable<LspClient>, query: string) => Promise<WorkspaceSymbolCollection>;
    /** Stop warming once a collection contains a row that answers the request. */
    hasResult: (collection: WorkspaceSymbolCollection) => boolean;
    routeMatches?: (client: LspClient) => boolean;
    /** Absolute request scopes, identifying the all-roots pass. */
    scopes?: readonly string[];
    /** The initial rows already answer the request for routes that index their workspace. */
    skipFirstResultRoutes?: boolean;
    /** The caller's rows predate a recorded pass; collect again before returning. */
    initialStale?: boolean;
    query: string;
    control?: CodeRequestControl;
  }): Promise<{
    collection: WorkspaceSymbolCollection | null;
    /** False only when every probe the server classified landed in an inferred project. */
    coverageConfirmed: boolean;
    inferredProbeCount: number;
    /** Coverage limits of all-roots passes: roots past the limit, or a config change during the pass. */
    coverageGaps: string[];
  }> {
    const { findWarmTargets, getWarmPosition, collect, hasResult, routeMatches, query, control } =
      options;
    const coverageGaps: string[] = [];
    /** An all-roots pass opened a project after the last collection. */
    let collectionStale = options.initialStale === true;
    let latestCollection: WorkspaceSymbolCollection | null = null;
    // A route with no inferred probe keeps today's evidence: non-TypeScript
    // servers index the workspace, and `unknown` cannot prove a gap.
    const routeCoverage: boolean[] = [];
    let inferredProbeCount = 0;
    const outcome = () => ({
      collection: latestCollection,
      coverageConfirmed: routeCoverage.every(Boolean),
      inferredProbeCount,
      coverageGaps,
    });

    const warmClients = this.workspaceSymbolWarmClients(
      routeMatches,
      options.skipFirstResultRoutes === true,
    );
    for (const client of warmClients) {
      const allRoots = this.warmsEveryWorkspaceSymbolProject(client);
      if (!allRoots && collectionStale) {
        latestCollection = await collect(this.clients.values(), query);
        collectionStale = false;
        if (hasResult(latestCollection)) return outcome();
      }
      const serverConfig = this.config.servers[client.name];
      if (!serverConfig) continue;

      const pass = allRoots
        ? await this.joinOrBeginWorkspaceSymbolRouteWarmup(client, options.scopes, control)
        : null;
      if (pass && "recorded" in pass) {
        if (pass.recorded) coverageGaps.push(pass.recorded);
        // Another query's pass may have loaded projects after this query's rows.
        collectionStale ||= pass.waited;
        continue;
      }
      // Marker roots whose program an earlier candidate already loaded.
      const coveredRoots = new Set<string>();
      let routeInferredProbes = 0;
      let failedProbes = 0;
      let rootLimitGap: string | null = null;
      let roots = 0;
      const configGeneration = this.projectConfigGeneration;
      const timing = { startedAt: Date.now(), requestTimings: new RequestTimingBatch() };
      try {
        const candidates = findWarmTargets(
          client.root,
          serverConfig.rootMarkers,
          serverConfig.fileTypes,
        );
        const limited = allRoots
          ? limitWorkspaceSymbolWarmRoots(candidates)
          : { targets: candidates.slice(0, 24), gap: null };
        rootLimitGap = limited.gap;
        roots = new Set(limited.targets.map((target) => target.projectRoot)).size;
        for (const target of limited.targets) {
          if (coveredRoots.has(target.projectRoot)) continue;
          // A file probe does not load every program under the route root.
          const fileKey = `${client.name}:${path.resolve(target.file)}`;
          const previous = this.warmedWorkspaceSymbolFiles.get(fileKey);
          if (previous === "inferred") {
            routeInferredProbes++;
            inferredProbeCount++;
            continue;
          }
          if (previous !== undefined) {
            coveredRoots.add(target.projectRoot);
            continue;
          }

          const membership = await this.probeWorkspaceSymbolWarmFile(
            client.name,
            target.file,
            getWarmPosition,
            { control, requestTimings: allRoots ? timing.requestTimings : undefined },
          );
          if (membership === null) {
            failedProbes++;
            continue;
          }
          this.warmedWorkspaceSymbolFiles.set(fileKey, membership);
          if (membership === "inferred") {
            // The file loaded only its own inferred project; workspace/symbol
            // still cannot see the configured program, so try the next file
            // without collecting: a hit here could come from that inferred
            // project alone and would hide the configured program's rows.
            routeInferredProbes++;
            inferredProbeCount++;
            continue;
          }

          coveredRoots.add(target.projectRoot);
          if (allRoots) {
            // Another root may declare the same name, so keep loading before collecting.
            collectionStale = true;
            continue;
          }
          latestCollection = await collect(this.clients.values(), query);
          if (hasResult(latestCollection)) {
            return { ...outcome(), coverageConfirmed: true };
          }
        }
      } finally {
        pass?.finish();
      }
      const covered = coveredRoots.size > 0 || routeInferredProbes === 0;
      routeCoverage.push(covered);
      if (!allRoots) continue;
      if (rootLimitGap) coverageGaps.push(rootLimitGap);
      // A failed probe is retried, and an inferred-only route recounted, by the next query.
      if (configGeneration !== this.projectConfigGeneration) {
        // The change may have added a root this pass never saw; the next query runs its own pass.
        coverageGaps.push(PROJECT_CONFIG_CHANGED_GAP);
      } else if (pass && failedProbes === 0 && covered) {
        this.warmedWorkspaceSymbolRoutes.set(pass.routeKey, rootLimitGap);
      }
      const counts = { roots, loadedRoots: coveredRoots.size, failedProbes };
      this.recordWarmPassEvent(
        client.name,
        {
          ...counts,
          inferredProbes: routeInferredProbes,
          limited: rootLimitGap !== null,
          ...timing,
        },
        control,
      );
    }

    if (collectionStale || (inferredProbeCount > 0 && latestCollection === null)) {
      latestCollection = await collect(this.clients.values(), query);
    }
    // A completed-empty retry replaces an earlier failure too.
    return outcome();
  }

  /**
   * Routes to warm for a symbol query. All-roots routes go first so a
   * first-result route cannot end the search before them.
   */
  private workspaceSymbolWarmClients(
    routeMatches: ((client: LspClient) => boolean) | undefined,
    skipFirstResultRoutes: boolean,
  ): LspClient[] {
    const clients = Array.from(this.clients.values()).filter(
      (client) =>
        (!routeMatches || routeMatches(client)) &&
        client.status === "running" &&
        Boolean(client.serverCapabilities?.workspaceSymbolProvider) &&
        this.config.servers[client.name] !== undefined,
    );
    const allRoots = clients.filter((client) => this.warmsEveryWorkspaceSymbolProject(client));
    return skipFirstResultRoutes
      ? allRoots
      : [...allRoots, ...clients.filter((client) => !allRoots.includes(client))];
  }

  /**
   * Wait for in-flight all-roots passes on this route, then report the
   * recorded pass or register this query's own. The last check and the
   * registration share one synchronous step: with an await between them,
   * concurrent queries each see no pass and each start one.
   */
  private async joinOrBeginWorkspaceSymbolRouteWarmup(
    client: LspClient,
    scopes: readonly string[] | undefined,
    control?: CodeRequestControl,
  ): Promise<
    { waited: boolean; recorded: string | null } | { routeKey: string; finish: () => void }
  > {
    const routeKey = this.workspaceSymbolRouteWarmKey(client, scopes);
    let waited = false;
    for (
      let running = this.pendingWorkspaceSymbolRouteWarmups.get(routeKey);
      running !== undefined;
      running = this.pendingWorkspaceSymbolRouteWarmups.get(routeKey)
    ) {
      waited = true;
      await raceRequestControl(running, control);
    }
    const recorded = this.warmedWorkspaceSymbolRoute(client, scopes);
    if (recorded !== undefined) return { waited, recorded };

    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.pendingWorkspaceSymbolRouteWarmups.set(routeKey, pending);
    // The pass opens one file per project root; publish their tracking once.
    const endTrackedFilesBatch = this.beginTrackedFilesBatch();
    return {
      routeKey,
      finish: () => {
        endTrackedFilesBatch();
        if (this.pendingWorkspaceSymbolRouteWarmups.get(routeKey) === pending) {
          this.pendingWorkspaceSymbolRouteWarmups.delete(routeKey);
        }
        release();
      },
    };
  }

  /**
   * Open one warm-up file and report the project the server placed it in;
   * `null` when the file could not be opened or probed. With
   * `probe.requestTimings`, the probe's completed requests are added to that
   * batch.
   */
  private async probeWorkspaceSymbolWarmFile(
    serverName: string,
    file: string,
    getWarmPosition: (
      symbols: import("../config/types.ts").DocumentSymbol[] | SymbolInformation[] | null,
    ) => import("../config/types.ts").Position | null,
    probe: { control?: CodeRequestControl; requestTimings?: RequestTimingBatch },
  ): Promise<ProjectMembership | null> {
    const { control, requestTimings } = probe;
    const openedClient = await this.ensureFileOpen(file, { control });
    if (!openedClient) {
      this.recordWarmProbeEvent(serverName, file, "open-failed", control);
      return null;
    }
    this.workspaceSymbolLoadGeneration++;
    // A cancelled pass must not mark projects warmed on its way out.
    throwIfCodeRequestInterrupted(control);
    const requestControl: BatchedRequestControl | undefined = requestTimings
      ? { ...control, requestTimings }
      : control;
    if (!(await this.probeDocumentSymbols(openedClient, file, getWarmPosition, requestControl))) {
      this.recordWarmProbeEvent(serverName, file, "probe-unavailable", control);
      return null;
    }
    const reported = await openedClient.projectMembership(file, requestControl);
    throwIfCodeRequestInterrupted(control);
    // The native server reports no membership. It does not keep a project loaded
    // for an open file that project excludes, so the pass tries the next candidate.
    const excluded =
      reported === "unknown" &&
      serverName === "typescript" &&
      getFileScopeDecision(file, this.cwd).status === "excluded";
    const membership = excluded ? "inferred" : reported;
    // An all-roots pass counts its loaded roots in the `warm-pass` summary.
    if (!requestTimings || membership === "inferred") {
      this.recordWarmProbeEvent(serverName, file, excluded ? "excluded" : membership, control);
    }
    return membership;
  }

  /**
   * Record one workspace-symbol warm-up probe: which file was opened and
   * whether the server placed it in a configured project. `unknown` means the
   * route cannot report membership (non-TypeScript or native TS7). `excluded`
   * is a native TS7 probe of a file its nearest project config excludes; the
   * pass treats it like `inferred`. An all-roots pass records only probes that
   * did not load a root: failed opens, unavailable probes, and inferred or
   * excluded files.
   */
  private recordWarmProbeEvent(
    serverName: string,
    file: string,
    outcome: ProjectMembership | "excluded" | "open-failed" | "probe-unavailable",
    control?: CodeRequestControl,
  ): void {
    try {
      recordDebugEvent({
        operationId: control?.operationId,
        source: "lsp",
        level: "debug",
        category: "workspace-symbol.warm-probe",
        message: `Workspace-symbol warm-up probe: ${outcome}`,
        cwd: boundCwd(this.cwd),
        data: {
          server: truncateIdentity(serverName),
          file: truncateIdentity(displayRelativeFilePath(file, this.cwd)),
          outcome,
        },
      });
    } catch {
      // Warm-up telemetry must never change query behavior.
    }
  }

  private async warmSemanticProject(
    client: LspClient,
    filePath: string | readonly string[],
    preferExactFile: boolean = false,
    control?: CodeRequestControl,
  ): Promise<void> {
    const serverConfig = this.config.servers[client.name];
    if (!serverConfig) return;

    const candidates = (typeof filePath === "string" ? [filePath] : filePath).map((file) =>
      resolveSessionPath(this.cwd, file),
    );
    const resolvedFile = candidates[0];
    if (!resolvedFile) return;
    const projectRoot = preferExactFile
      ? resolveRootForFile(resolvedFile, client.name, serverConfig.rootMarkers, {
          knownRoots: this.knownRoots,
          cwd: this.cwd,
        })
      : client.root;
    const projectKey = this.workspaceSymbolProjectKey(client.name, projectRoot);
    if (this.warmedSemanticProjects.has(projectKey)) return;

    const pending = this.pendingWarmProbes.get(projectKey);
    if (pending !== undefined) {
      // The shared probe keeps running for other consumers; only this
      // caller's wait stops when it cancels.
      await raceRequestControl(pending, control);
      return;
    }

    const probe = this.performWarmProbe(client, candidates, projectKey, control);
    this.pendingWarmProbes.set(projectKey, probe);
    try {
      await raceRequestControl(probe, control);
    } finally {
      if (this.pendingWarmProbes.get(projectKey) === probe) {
        this.pendingWarmProbes.delete(projectKey);
      }
    }
  }

  /**
   * Probe candidates in order until one loads a non-inferred project.
   * The project is marked warmed after any successful probe so files that
   * really sit in inferred projects are not reprobed on every request.
   */
  private async performWarmProbe(
    client: LspClient,
    candidates: readonly string[],
    projectKey: string,
    control?: CodeRequestControl,
  ): Promise<void> {
    const key = clientKey(client.name, client.root);
    // The probe is shared state for concurrent callers. One caller's
    // cancellation must not cancel the shared in-flight queries, so only the
    // Debug Operation ID is forwarded; each caller races its own wait above.
    const sharedControl = { operationId: control?.operationId };
    let warmed = false;
    for (const [index, resolvedFile] of candidates.entries()) {
      if (this.clients.get(key) !== client) return;
      const openedClient = await this.ensureFileOpen(resolvedFile);
      if (!openedClient || openedClient !== client || this.clients.get(key) !== client) continue;
      const available = await this.probeDocumentSymbols(
        openedClient,
        resolvedFile,
        getWorkspaceSymbolWarmPosition,
        sharedControl,
      );
      if (!available) continue;
      warmed = true;
      if (index === candidates.length - 1) break;
      const membership = await openedClient.projectMembership(resolvedFile, sharedControl);
      if (membership !== "inferred") break;
    }
    if (warmed && this.clients.get(key) === client) {
      this.warmedSemanticProjects.add(projectKey);
    }
  }

  private async probeDocumentSymbols(
    client: LspClient,
    file: string,
    getWarmPosition: (
      symbols: import("../config/types.ts").DocumentSymbol[] | SymbolInformation[] | null,
    ) => import("../config/types.ts").Position | null,
    control?: CodeRequestControl,
  ): Promise<boolean> {
    const symbols = control
      ? await client.documentSymbols(file, control)
      : await client.documentSymbols(file);
    if (symbols.kind === "unavailable") return false;
    const hoverPosition = getWarmPosition(symbols.data);
    if (hoverPosition) {
      if (control) await client.hover(file, hoverPosition, control);
      else await client.hover(file, hoverPosition);
    }
    return true;
  }

  private workspaceSymbolProjectKey(serverName: string, projectRoot: string): string {
    return `${serverName}:${path.resolve(projectRoot)}`;
  }

  private abortBackgroundWorkspaceSymbolWarmup(key: string): void {
    this.backgroundWorkspaceSymbolWarmups.get(key)?.abort.abort();
    this.backgroundWorkspaceSymbolWarmups.delete(key);
  }

  private clearWarmedWorkspaceSymbolFiles(serverName: string, root: string): void {
    // The route is restarting or retiring: its background pass must not keep opening files.
    this.abortBackgroundWorkspaceSymbolWarmup(clientKey(serverName, root));
    const prefix = `${serverName}:${path.resolve(root)}`;
    for (const key of Array.from(this.warmedWorkspaceSymbolFiles.keys())) {
      if (key === prefix || key.startsWith(`${prefix}${path.sep}`)) {
        this.warmedWorkspaceSymbolFiles.delete(key);
      }
    }
    for (const key of Array.from(this.warmedWorkspaceSymbolRoutes.keys())) {
      if (key.startsWith(`${prefix}\0`)) this.warmedWorkspaceSymbolRoutes.delete(key);
    }
  }

  /**
   * True for routes whose `workspace/symbol` searches only loaded projects.
   * Other servers index their workspace, so one answering row is enough.
   */
  private warmsEveryWorkspaceSymbolProject(client: LspClient): boolean {
    return client.name === "typescript";
  }

  /**
   * Identity of one all-roots pass. A scope that contains the route root
   * selects every project root, so it shares the unscoped pass: `code_find`
   * passes the workspace root as its default scope, symbol targets pass none.
   */
  private workspaceSymbolRouteWarmKey(client: LspClient, scopes?: readonly string[]): string {
    const root = path.resolve(client.root);
    const prefix = `${client.name}:${root}`;
    const narrowing = scopes?.some((scope) => projectRoots.isWithinOrEqual(scope, root))
      ? []
      : [...(scopes ?? [])];
    return `${prefix}\0${narrowing.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join("\0")}`;
  }

  /** The recorded all-roots pass for these scopes; an unscoped pass covers every scope. */
  private warmedWorkspaceSymbolRoute(
    client: LspClient,
    scopes?: readonly string[],
  ): string | null | undefined {
    const key = this.workspaceSymbolRouteWarmKey(client, scopes);
    return this.warmedWorkspaceSymbolRoutes.has(key)
      ? this.warmedWorkspaceSymbolRoutes.get(key)
      : this.warmedWorkspaceSymbolRoutes.get(this.workspaceSymbolRouteWarmKey(client));
  }

  /** True when a matching route still needs an all-roots pass or carries its coverage limit. */
  private hasUnconfirmedWorkspaceSymbolRoute(
    routeMatches: (client: LspClient) => boolean,
    scopes?: readonly string[],
  ): boolean {
    return Array.from(this.clients.values()).some(
      (client) =>
        routeMatches(client) &&
        client.status === "running" &&
        Boolean(client.serverCapabilities?.workspaceSymbolProvider) &&
        this.warmsEveryWorkspaceSymbolProject(client) &&
        this.warmedWorkspaceSymbolRoute(client, scopes) !== null,
    );
  }

  private clearWarmedSemanticProjects(serverName: string, root: string): void {
    const prefix = `${serverName}:${path.resolve(root)}`;
    for (const key of Array.from(this.warmedSemanticProjects)) {
      if (key === prefix || key.startsWith(`${prefix}${path.sep}`)) {
        this.warmedSemanticProjects.delete(key);
      }
    }
  }

  private clearPendingWarmProbes(serverName: string, root: string): void {
    const prefix = `${serverName}:${path.resolve(root)}`;
    for (const key of Array.from(this.pendingWarmProbes.keys())) {
      if (key === prefix || key.startsWith(`${prefix}${path.sep}`)) {
        this.pendingWarmProbes.delete(key);
      }
    }
  }
}

/** Coverage limit of an all-roots pass that a project-config change overtook. */
const PROJECT_CONFIG_CHANGED_GAP =
  "Workspace-symbol coverage is limited: a project config changed while projects were loading. Retry to include every project.";

/** Invalidate parsed project configs; returns whether any config changed. */
function invalidateProjectConfigCaches(changes: readonly FileEvent[]): boolean {
  let changed = false;
  for (const change of changes) {
    const configPath = uriToFile(change.uri);
    if (!isProjectConfigFileName(path.basename(configPath))) continue;
    changed = true;
    invalidateTsconfigCacheForConfig(configPath);
    if (change.type === FileChangeType.Created) {
      invalidateTsconfigCacheForConfigDir(path.dirname(configPath));
    }
  }
  return changed;
}

function collectClientDiagnosticEvidenceDocuments(
  snapshots: Iterable<ClientDiagnosticSnapshot>,
  cwd: string,
): DiagnosticEvidenceDocument[] {
  return Array.from(snapshots).flatMap((snapshot) =>
    snapshot.documents.map((document) => ({
      file: relativeFilePathFromUri(document.uri, cwd),
      status: document.status,
      ...(document.reason ? { reason: document.reason } : {}),
    })),
  );
}

function collectOutstandingDiagnosticSummaryEntries(
  snapshots: Iterable<ClientDiagnosticSnapshot>,
  cwd: string,
  includeFile: (file: string) => boolean,
  maxSeverity: number,
): OutstandingDiagnosticSummaryEntry[] {
  const fileDiags = new Map<string, OutstandingDiagnosticSummaryEntry>();
  for (const snapshot of snapshots) {
    for (const entry of snapshot.entries) {
      const file = relativeFilePathFromUri(entry.uri, cwd);
      if (!includeFile(file)) continue;
      const existing = fileDiags.get(file) ?? createOutstandingDiagnosticSummary(file);
      const next = accumulateOutstandingDiagnostics(existing, entry.diagnostics, maxSeverity);
      if (next.total > 0) fileDiags.set(file, next);
    }
  }
  return Array.from(fileDiags.values()).sort(
    (a, b) =>
      b.errors - a.errors ||
      b.warnings - a.warnings ||
      b.information - a.information ||
      b.hints - a.hints ||
      a.file.localeCompare(b.file),
  );
}
