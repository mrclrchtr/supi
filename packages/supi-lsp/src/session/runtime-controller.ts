// LSP session runtime controller — pi-independent lifecycle for LSP session management.
//
// This controller owns session start/shutdown for one cwd:
//   - Creates and disposes the LspManager
//   - Publishes WorkspaceLspRuntime states through the existing registry
//   - Exposes the data the umbrella adapter will need later
//
// It does NOT import pi event types or ExtensionAPI.

// biome-ignore lint/style/noExcessiveLinesPerFile: session lifecycle, capability projection, and telemetry stay in one controller.
import type {
  CFamilyFileAssociationResolver,
  WorkspaceRuntime,
} from "@mrclrchtr/supi-code-runtime/api";
import type { SupiProjectTrust } from "@mrclrchtr/supi-core/config";
import {
  recordDebugEvent,
  truncateDebugIdentity as truncateIdentity,
} from "@mrclrchtr/supi-core/debug";
import { getExplicitlyDisabledLanguages, loadConfig } from "../config/config.ts";
import { clearTsconfigCache } from "../config/tsconfig-scope.ts";
import type { DetectedProjectServer, LspConfig, ProjectServerInfo } from "../config/types.ts";
import { LspManager, type ManagerLifecycleTransition } from "../manager/manager.ts";
import {
  type AutomaticLspPathPolicy,
  createDefaultAutomaticLspPathPolicy,
} from "../workspace-path-policy.ts";
import {
  markLspCapabilitiesReady,
  registerPendingLspCapabilities,
  unregisterLspCapabilities,
} from "./runtime-registration.ts";
import {
  clearWorkspaceLspRuntime,
  createWorkspaceLspRuntimeOwner,
  setWorkspaceLspRuntimeState,
  type WorkspaceLspRuntime,
} from "./runtime-registry.ts";
import { recordLspRuntimeTransition } from "./runtime-transition-debug.ts";
import { scanMissingServers, scanProjectCapabilities, startDetectedServers } from "./scanner.ts";

// ── Types ─────────────────────────────────────────────────────────────

/** Starting state before {@link LspRuntimeController.start} is called. */
export type LspControllerState =
  | LspControllerInitial
  | LspControllerPending
  | LspControllerReady
  | LspControllerDisabled
  | LspControllerUnavailable;

interface LspControllerInitial {
  kind: "initial";
}

interface LspControllerPending {
  kind: "pending";
}

type WorkspaceLspRuntimeOwner = ReturnType<typeof createWorkspaceLspRuntimeOwner>;

interface LspControllerReady {
  kind: "ready";
  runtimeOwner: WorkspaceLspRuntimeOwner;
  workspaceRuntime: WorkspaceLspRuntime;
  projectServers: ProjectServerInfo[];
  detectedServers: DetectedProjectServer[];
  config: LspConfig;
  automaticPathPolicy: AutomaticLspPathPolicy;
}

interface LspControllerDisabled {
  kind: "disabled";
  message: string;
}

interface LspControllerUnavailable {
  kind: "unavailable";
  reason: string;
}

/** Options for one LSP runtime controller. */
export interface LspRuntimeControllerOptions {
  /** Trust of the project; project server configuration applies only when trusted. */
  readonly trust: SupiProjectTrust;
  /** A policy captured by the owning workspace host. */
  readonly automaticPathPolicy?: AutomaticLspPathPolicy;
  /** The same immutable C-family association snapshot used by Tree-sitter. */
  readonly fileAssociations?: CFamilyFileAssociationResolver;
  /**
   * Reports whether the configuration owner selected by the caller is still current.
   * Checked after cleanup and before synchronous config reads; a false result
   * publishes an unavailable configuration error without loading foreign config.
   */
  readonly isConfigurationCurrent?: () => boolean;
}

/** Result type from {@link LspRuntimeController.start}. */
export type LspStartResult =
  | { kind: "ready"; runtime: WorkspaceLspRuntime }
  | { kind: "disabled"; message: string }
  | { kind: "unavailable"; reason: string };

/** Cause of one observable LSP runtime lifecycle transition. */
export type LspRuntimeTransitionKind =
  | "startup"
  | "readiness"
  | "crash"
  | "recovery"
  | "retirement"
  | "shutdown"
  | "tracked-files";

/** Immutable aggregate state published when the LSP runtime changes. */
export interface LspRuntimeTransition {
  /** Monotonic transition generation for this controller instance. */
  readonly generation: number;
  readonly kind: LspRuntimeTransitionKind;
  /** True only when at least one concrete client is active and ready. */
  readonly semanticReady: boolean;
  readonly projectServers: readonly ProjectServerInfo[];
}

/** Listener for aggregate LSP runtime transitions. */
export type LspRuntimeTransitionListener = (transition: LspRuntimeTransition) => void;

function supersededStartResult(): LspStartResult {
  return { kind: "unavailable", reason: "LSP startup was superseded by a newer lifecycle event." };
}

// ── Controller ────────────────────────────────────────────────────────

/**
 * Pi-independent LSP session lifecycle controller.
 *
 * Use this in the umbrella extension (supi-code-intelligence) instead of
 * reaching into substrate extension internals.
 *
 * @example
 * ```ts
 * const controller = new LspRuntimeController(cwd, undefined, { trust });
 * const result = await controller.start();
 * if (result.kind === "ready") {
 *   // use result.runtime for workspace LSP operations
 * }
 * // later
 * await controller.shutdown();
 * ```
 */
export class LspRuntimeController {
  readonly #cwd: string;
  readonly #options: LspRuntimeControllerOptions;
  #state: LspControllerState;
  #capabilityRuntime: WorkspaceRuntime | null;
  #activeManager: LspManager | null = null;
  #latestManagerTransition: ManagerLifecycleTransition | null = null;
  #projectedSemanticReady: boolean | null = null;
  #lifecycleGeneration = 0;
  #latestLifecycleTransition: LspRuntimeTransition | null = null;
  readonly #lifecycleListeners = new Set<LspRuntimeTransitionListener>();
  /** Monotonic ownership token for starts, shutdowns, and manager callbacks. */
  #readinessGeneration = 0;
  /** Explicit disablement captured with the active server configuration. */
  #activeExplicitlyDisabledLanguages: readonly string[] = [];
  /** Validation failure from the configuration snapshot used by automatic work. */
  #configurationError: string | null = null;

  constructor(
    cwd: string,
    runtime: WorkspaceRuntime | undefined,
    options: LspRuntimeControllerOptions,
  ) {
    this.#cwd = cwd;
    this.#options = options;
    this.#state = { kind: "initial" };
    this.#capabilityRuntime = runtime ?? null;
  }

  /** The workspace cwd this controller was created for. */
  get cwd(): string {
    return this.#cwd;
  }

  /** Current controller state. */
  get kind(): LspControllerState["kind"] {
    return this.#state.kind;
  }

  /** Workspace LSP operations, only available when state is "ready". */
  get workspaceRuntime(): WorkspaceLspRuntime | null {
    return this.#state.kind === "ready" ? this.#state.workspaceRuntime : null;
  }

  /** Project server info, only available when state is "ready". */
  get projectServers(): ProjectServerInfo[] {
    if (this.#state.kind === "ready") return this.#state.projectServers;
    return [];
  }

  /** Detected servers, only available when state is "ready". */
  get detectedServers(): DetectedProjectServer[] {
    if (this.#state.kind === "ready") return this.#state.detectedServers;
    return [];
  }

  /** Automatic path policy captured for the active runtime. */
  get automaticPathPolicy(): AutomaticLspPathPolicy | null {
    if (this.#state.kind === "ready") return this.#state.automaticPathPolicy;
    return null;
  }

  /** The WorkspaceRuntime registered for this session's cwd. */
  get capabilityRuntime(): WorkspaceRuntime | null {
    return this.#capabilityRuntime;
  }

  /** Attach the capability broker used for semantic registration. */
  setRuntime(runtime: WorkspaceRuntime): void {
    this.#capabilityRuntime = runtime;
  }

  /**
   * Latest published aggregate transition, including transitions published while pending.
   * Read this snapshot instead of recomputing project-server status on every render.
   */
  get latestLifecycleTransition(): LspRuntimeTransition | null {
    return this.#latestLifecycleTransition;
  }

  /**
   * Subscribe to aggregate runtime transitions.
   *
   * A late subscriber immediately receives the latest transition. The returned
   * function is idempotent and stops all later notifications for this listener.
   */
  subscribeLifecycle(listener: LspRuntimeTransitionListener): () => void {
    this.#lifecycleListeners.add(listener);
    if (this.#latestLifecycleTransition) {
      this.notifyLifecycleListener(listener, this.#latestLifecycleTransition);
    }
    return () => {
      this.#lifecycleListeners.delete(listener);
    };
  }

  /**
   * Start the LSP session for this controller's cwd.
   *
   * Loads the server configuration and one automatic path snapshot, creates
   * the manager, starts detected servers,
   * publishes the session service, and registers capabilities.
   *
   * Always attempts detected servers unless they were explicitly disabled
   * per language via `lsp.servers.<language>.enabled: false`.
   *
   * Returns the start result and updates the controller's state.
   */
  async start(): Promise<LspStartResult> {
    const generation = ++this.#readinessGeneration;
    clearTsconfigCache();

    // Restart safety: shut down any existing session before creating a new one
    await this.cleanupExistingSession();
    if (generation !== this.#readinessGeneration) return supersededStartResult();

    let automaticPathPolicy: AutomaticLspPathPolicy;
    let config: LspConfig;
    let explicitlyDisabledLanguages: string[];
    try {
      if (this.#options.isConfigurationCurrent && !this.#options.isConfigurationCurrent()) {
        throw new Error(
          "Pi agent directory changed before LSP configuration was loaded; refusing to start with another directory's configuration.",
        );
      }
      automaticPathPolicy =
        this.#options.automaticPathPolicy ??
        createDefaultAutomaticLspPathPolicy(this.#cwd, {
          trust: this.#options.trust,
        });
      config = loadConfig(this.#cwd, {
        trust: this.#options.trust,
      });
      explicitlyDisabledLanguages = getExplicitlyDisabledLanguages(this.#cwd, {
        trust: this.#options.trust,
      });
    } catch (error: unknown) {
      this.#configurationError =
        error instanceof Error && error.message ? error.message : String(error);
      return this.setUnavailable(error, generation);
    }
    this.#configurationError = null;
    try {
      return await this.initializeLspSession(
        config,
        automaticPathPolicy,
        explicitlyDisabledLanguages,
        generation,
      );
    } catch (error: unknown) {
      return this.setUnavailable(error, generation);
    }
  }

  /**
   * Shut down any existing LSP session before starting a new one.
   */
  private async cleanupExistingSession(): Promise<void> {
    if (this.#state.kind !== "ready") return;
    this.#activeManager = null;
    this.#latestManagerTransition = null;
    await this.#state.runtimeOwner.shutdown();
    if (this.#capabilityRuntime) unregisterLspCapabilities(this.#capabilityRuntime, this.#cwd);
    this.#projectedSemanticReady = null;
    clearWorkspaceLspRuntime(this.#cwd);
  }

  /** Publish an explicit disabled state when no language-server routes remain enabled. */
  private setDisabled(generation: number): LspStartResult {
    if (generation !== this.#readinessGeneration) return supersededStartResult();
    const message = "All language servers are disabled by configuration.";
    this.#activeManager = null;
    this.#latestManagerTransition = null;
    if (this.#capabilityRuntime) unregisterLspCapabilities(this.#capabilityRuntime, this.#cwd);
    this.#projectedSemanticReady = null;
    this.#state = { kind: "disabled", message };
    setWorkspaceLspRuntimeState(this.#cwd, { kind: "disabled" });
    return { kind: "disabled", message };
  }

  /** Set controller state to unavailable with the given error. */
  private setUnavailable(error: unknown, generation: number): LspStartResult {
    if (generation !== this.#readinessGeneration) return supersededStartResult();
    const reason = error instanceof Error ? error.message : String(error);
    this.#activeManager = null;
    this.#latestManagerTransition = null;
    this.#activeExplicitlyDisabledLanguages = [];
    if (this.#capabilityRuntime) unregisterLspCapabilities(this.#capabilityRuntime, this.#cwd);
    this.#projectedSemanticReady = null;
    this.#state = { kind: "unavailable", reason };
    setWorkspaceLspRuntimeState(this.#cwd, { kind: "unavailable", reason });
    return { kind: "unavailable", reason };
  }

  /**
   * Initialize the LSP session: create manager, detect and start servers,
   * publish service state and capabilities.
   */
  private async initializeLspSession(
    config: LspConfig,
    automaticPathPolicy: AutomaticLspPathPolicy,
    explicitlyDisabledLanguages: readonly string[],
    generation: number,
  ): Promise<LspStartResult> {
    if (generation !== this.#readinessGeneration) return supersededStartResult();
    clearWorkspaceLspRuntime(this.#cwd);
    this.#activeExplicitlyDisabledLanguages = [...explicitlyDisabledLanguages];
    if (Object.keys(config.servers).length === 0) return this.setDisabled(generation);
    this.#state = { kind: "pending" };

    let manager: LspManager;
    manager = new LspManager(
      config,
      this.#cwd,
      (transition) => {
        this.handleManagerLifecycle(manager, generation, transition);
      },
      automaticPathPolicy,
      this.#options.fileAssociations,
    );
    this.#activeManager = manager;
    this.#latestManagerTransition = null;
    this.publishLifecycle("startup", false, []);
    setWorkspaceLspRuntimeState(this.#cwd, { kind: "pending" });

    const detectedServers = scanProjectCapabilities(
      config,
      this.#cwd,
      undefined,
      automaticPathPolicy,
    );
    manager.registerDetectedServers(detectedServers);
    await startDetectedServers(manager, detectedServers, automaticPathPolicy);
    if (generation !== this.#readinessGeneration) {
      if (this.#activeManager === manager) this.#activeManager = null;
      await manager.shutdownAll();
      return supersededStartResult();
    }

    // Not awaited: the pass loads TypeScript projects for the first symbol query.
    void manager.startWorkspaceSymbolWarmup();

    const runtimeOwner = createWorkspaceLspRuntimeOwner(manager);
    const workspaceRuntime = runtimeOwner.runtime;
    setWorkspaceLspRuntimeState(this.#cwd, { kind: "ready", runtime: workspaceRuntime });

    if (this.#capabilityRuntime) {
      registerPendingLspCapabilities(this.#capabilityRuntime, this.#cwd, workspaceRuntime);
      this.#projectedSemanticReady = false;
    }

    const latestManagerTransition = this
      .#latestManagerTransition as ManagerLifecycleTransition | null;
    const projectServers = [
      ...(latestManagerTransition?.projectServers ?? workspaceRuntime.getProjectServers()),
    ];
    const semanticReady =
      latestManagerTransition?.semanticReady ??
      projectServers.some((server) => server.status === "running" && server.ready);

    this.#state = {
      kind: "ready",
      runtimeOwner,
      workspaceRuntime,
      projectServers,
      detectedServers,
      config,
      automaticPathPolicy,
    };

    this.projectSemanticReadiness(workspaceRuntime, semanticReady);

    return { kind: "ready", runtime: workspaceRuntime };
  }

  private handleManagerLifecycle(
    manager: LspManager,
    readinessGeneration: number,
    transition: ManagerLifecycleTransition,
  ): void {
    if (readinessGeneration !== this.#readinessGeneration) return;
    if (this.#activeManager !== manager) return;
    this.#latestManagerTransition = transition;
    if (this.#state.kind === "ready") {
      this.#state.projectServers = [...transition.projectServers];
      this.projectSemanticReadiness(this.#state.workspaceRuntime, transition.semanticReady);
    }
    this.publishLifecycle(transition.kind, transition.semanticReady, transition.projectServers);
  }

  private projectSemanticReadiness(
    workspaceRuntime: WorkspaceLspRuntime,
    semanticReady: boolean,
  ): void {
    if (!this.#capabilityRuntime) return;
    if (semanticReady) {
      if (this.#projectedSemanticReady === true) return;
      markLspCapabilitiesReady(this.#capabilityRuntime, this.#cwd);
      this.#projectedSemanticReady = true;
      this.recordCapabilityTransition(true);
      return;
    }
    if (this.#projectedSemanticReady === false) return;
    registerPendingLspCapabilities(this.#capabilityRuntime, this.#cwd, workspaceRuntime);
    this.#projectedSemanticReady = false;
    this.recordCapabilityTransition(false);
  }

  /** Record one semantic capability ready↔pending transition for telemetry. */
  private recordCapabilityTransition(ready: boolean): void {
    recordDebugEvent({
      source: "lsp",
      level: "debug",
      category: "capability.transition",
      message: `LSP capability transition: ${ready ? "ready" : "pending"}`,
      cwd: truncateIdentity(this.#cwd),
      data: { ready },
    });
  }

  private publishLifecycle(
    kind: LspRuntimeTransitionKind,
    semanticReady: boolean,
    projectServers: readonly ProjectServerInfo[],
  ): void {
    const transition: LspRuntimeTransition = {
      generation: ++this.#lifecycleGeneration,
      kind,
      semanticReady,
      projectServers: projectServers.map((server) => ({
        ...server,
        fileTypes: [...server.fileTypes],
        openFiles: [...server.openFiles],
      })),
    };
    recordLspRuntimeTransition(this.#cwd, transition);
    this.#latestLifecycleTransition = transition;
    for (const listener of this.#lifecycleListeners) {
      this.notifyLifecycleListener(listener, transition);
    }
  }

  private notifyLifecycleListener(
    listener: LspRuntimeTransitionListener,
    transition: LspRuntimeTransition,
  ): void {
    try {
      listener(transition);
    } catch {
      // Lifecycle observers must not alter runtime behavior.
    }
  }

  /**
   * Shut down the LSP session.
   *
   * Unregisters capabilities, clears the service state, and shuts down
   * all LSP clients.
   */
  async shutdown(): Promise<void> {
    this.#readinessGeneration++;
    clearTsconfigCache();
    this.#activeManager = null;
    this.#latestManagerTransition = null;
    this.#activeExplicitlyDisabledLanguages = [];
    this.#configurationError = null;

    if (this.#capabilityRuntime) {
      unregisterLspCapabilities(this.#capabilityRuntime, this.#cwd);
    }
    this.#projectedSemanticReady = null;

    if (this.#cwd) {
      clearWorkspaceLspRuntime(this.#cwd);
    }

    if (this.#state.kind === "ready") {
      await this.#state.runtimeOwner.shutdown();
    }

    this.#state = { kind: "initial" };
    this.publishLifecycle("shutdown", false, []);
  }

  /** Explicit language disablement captured by the active LSP session. */
  getExplicitlyDisabledLanguages(): readonly string[] {
    return [...this.#activeExplicitlyDisabledLanguages];
  }

  /** Configuration validation error that prevented automatic LSP startup, if any. */
  getConfigurationError(): string | null {
    return this.#configurationError;
  }

  /** Report missing executables and root-specific compiler selection failures. */
  getMissingServers(): ReturnType<typeof scanMissingServers> {
    if (this.#state.kind !== "ready") return [];
    return scanMissingServers(
      this.#state.config,
      this.#cwd,
      undefined,
      this.#state.automaticPathPolicy,
    );
  }
}
