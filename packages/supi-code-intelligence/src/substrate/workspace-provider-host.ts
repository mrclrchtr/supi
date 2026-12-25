import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { CFamilyFileAssociationResolver } from "@mrclrchtr/supi-code-runtime/api";
import { getDefaultWorkspaceRuntime } from "@mrclrchtr/supi-code-runtime/api";
import {
  loadAutomaticExclusionPatterns,
  type SupiProjectTrust,
  supiProjectTrustFor,
} from "@mrclrchtr/supi-core/config";
import {
  type AutomaticLspPathPolicy,
  LspRuntimeController,
  type WorkspaceLspRuntime,
} from "@mrclrchtr/supi-lsp/api";
import { TreeSitterRuntimeController } from "@mrclrchtr/supi-tree-sitter/api";
import { loadProjectFileAssociations } from "../config.ts";
import { inspectionPathPolicy } from "../inspection-config.ts";

const HOSTS = Symbol.for("supi-code-intelligence/workspace-provider-hosts");
const CLOSING_HOSTS = Symbol.for("supi-code-intelligence/closing-workspace-provider-hosts");
const SHUTDOWN_GRACE_MS = 2_000;

type HostRegistry = Map<string, WorkspaceProviderHost>;
type ClosingHostRegistry = Map<string, Promise<void>>;

/** One acquired reference to a process-shared Workspace provider host. */
export interface WorkspaceProviderHostLease {
  cwd: string;
  lspController: LspRuntimeController | null;
  /** Immutable automatic exclusion policy captured for this lease. */
  automaticPathPolicy: AutomaticLspPathPolicy;
  /** Shared immutable C-family language snapshot captured by the host. */
  fileAssociations: CFamilyFileAssociationResolver;
  sentinelSnapshot: Map<string, number>;
  /** Complete eligible paths at acquisition, never shared across sessions. */
  sourceBaseline: ReadonlySet<string> | null;
  release(): Promise<void>;
}

async function captureSourceBaseline(
  runtime: WorkspaceLspRuntime,
): Promise<ReadonlySet<string> | null> {
  try {
    const inventory = await runtime.scanWorkspaceSources();
    return inventory.status === "complete" ? new Set(inventory.files) : null;
  } catch {
    // Keep the lease usable. Health reports the missing starting inventory.
    return null;
  }
}

function registry(): HostRegistry {
  const global = globalThis as typeof globalThis & { [HOSTS]?: HostRegistry };
  global[HOSTS] ??= new Map();
  return global[HOSTS];
}

function closingRegistry(): ClosingHostRegistry {
  const global = globalThis as typeof globalThis & { [CLOSING_HOSTS]?: ClosingHostRegistry };
  global[CLOSING_HOSTS] ??= new Map();
  return global[CLOSING_HOSTS];
}

function canonicalPath(candidate: string): string {
  try {
    return realpathSync(candidate);
  } catch {
    return resolve(candidate);
  }
}

function settleWithin(operation: Promise<void>): Promise<void> {
  return Promise.race([
    operation.catch(() => undefined),
    new Promise<void>((resolveGrace) => {
      const timeout = setTimeout(resolveGrace, SHUTDOWN_GRACE_MS);
      timeout.unref?.();
    }),
  ]);
}

class WorkspaceProviderHost {
  readonly cwd: string;
  #leases = 0;
  #lsp: LspRuntimeController | null = null;
  #tree: TreeSitterRuntimeController | null = null;
  #treeStarted = false;
  #lspStarted = false;
  #settledStart = Promise.resolve();
  #closed = false;
  #automaticPathPolicy: AutomaticLspPathPolicy | null = null;
  #usesWorkspaceExclusions = false;
  #fileAssociations: CFamilyFileAssociationResolver | null = null;
  #projectTrusted: boolean | null = null;
  /** One Pi agent directory owns all providers and policies until shutdown. */
  #agentDir: string | null = null;

  constructor(cwd: string) {
    this.cwd = cwd;
  }

  #resolvePolicy(trust: SupiProjectTrust, exclude?: readonly string[]): AutomaticLspPathPolicy {
    if (!this.#automaticPathPolicy) return inspectionPathPolicy(this.cwd, trust, exclude);
    // Keep the first workspace policy stable across leases. An explicit caller must match it.
    if (!exclude && this.#usesWorkspaceExclusions) return this.#automaticPathPolicy;
    const patterns = exclude ?? loadAutomaticExclusionPatterns(this.cwd, { trust });
    if (!isDeepStrictEqual(patterns, this.#automaticPathPolicy.configuredPatterns)) {
      throw new Error("Cannot mix different exclusions on an active workspace host.");
    }
    return this.#automaticPathPolicy;
  }

  async acquire(
    projectTrusted: boolean,
    exclude?: readonly string[],
  ): Promise<WorkspaceProviderHostLease> {
    if (this.#closed) throw new Error("Workspace provider host is closed.");
    const agentDir = canonicalPath(getAgentDir());
    if (this.#agentDir !== null && this.#agentDir !== agentDir) {
      throw new Error(
        `Workspace ${this.cwd} already uses Pi agent directory ${this.#agentDir}. Cannot use ${agentDir} until all existing provider leases are released.`,
      );
    }
    if (this.#projectTrusted !== null && this.#projectTrusted !== projectTrusted) {
      throw new Error(
        `Workspace ${this.cwd} already uses projectTrusted=${this.#projectTrusted}. Cannot use projectTrusted=${projectTrusted} until all existing provider leases are released.`,
      );
    }
    // Pi's trust starts LSP; project SuPi config also needs a saved trust decision.
    const supiTrust = supiProjectTrustFor(this.cwd, projectTrusted);
    const fileAssociations =
      this.#fileAssociations ?? loadProjectFileAssociations(this.cwd, supiTrust);
    const automaticPathPolicy = this.#resolvePolicy(supiTrust, exclude);
    this.#agentDir = agentDir;
    this.#projectTrusted = projectTrusted;
    this.#fileAssociations = fileAssociations;
    this.#automaticPathPolicy = automaticPathPolicy;
    if (!exclude) this.#usesWorkspaceExclusions = true;
    // Count this pending acquirer before awaiting startup so the final active lease cannot shut it down.
    this.#leases++;
    this.#settledStart = this.#settledStart
      .then(() =>
        this.#startMissing(projectTrusted, supiTrust, {
          automaticPathPolicy,
          fileAssociations,
        }),
      )
      .catch(() => undefined);
    await this.#settledStart;
    const runtime =
      projectTrusted && this.#lsp?.kind === "ready" ? this.#lsp.workspaceRuntime : null;
    let released = false;
    return {
      cwd: this.cwd,
      lspController: projectTrusted ? this.#lsp : null,
      automaticPathPolicy,
      fileAssociations,
      sentinelSnapshot: runtime?.scanWorkspaceSentinels() ?? new Map(),
      sourceBaseline: runtime ? await captureSourceBaseline(runtime) : null,
      release: async () => {
        if (released) return;
        released = true;
        this.#leases--;
        if (this.#leases === 0) {
          await Promise.resolve();
          if (this.#leases !== 0) return;
          const shutdown = this.#shutdown();
          closingRegistry().set(this.cwd, shutdown);
          try {
            await shutdown;
          } finally {
            if (closingRegistry().get(this.cwd) === shutdown) closingRegistry().delete(this.cwd);
            registry().delete(this.cwd);
          }
        }
      },
    };
  }

  async #startMissing(
    projectTrusted: boolean,
    supiTrust: SupiProjectTrust,
    options: {
      automaticPathPolicy: AutomaticLspPathPolicy;
      fileAssociations: CFamilyFileAssociationResolver;
    },
  ): Promise<void> {
    const { automaticPathPolicy, fileAssociations } = options;
    const runtime = getDefaultWorkspaceRuntime();
    if (!this.#treeStarted) {
      this.#treeStarted = true;
      this.#tree = new TreeSitterRuntimeController(this.cwd, runtime, fileAssociations);
      await this.#tree.start().catch(() => undefined);
    }
    if (!projectTrusted || this.#lspStarted) return;
    this.#lspStarted = true;
    this.#lsp = new LspRuntimeController(this.cwd, runtime, {
      automaticPathPolicy,
      trust: supiTrust,
      fileAssociations,
      isConfigurationCurrent: () => this.#agentDir === canonicalPath(getAgentDir()),
    });
    await this.#lsp.start().catch(() => undefined);
  }

  async #shutdown(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await Promise.all([
      ...(this.#lsp ? [settleWithin(this.#lsp.shutdown())] : []),
      ...(this.#tree ? [this.#tree.shutdown()] : []),
    ]);
    this.#lsp = null;
    this.#tree = null;
    this.#automaticPathPolicy = null;
  }
}

/**
 * Acquire shared providers for one canonical workspace and active Pi agent directory.
 * A different active agent directory is rejected until all existing leases are released.
 */
export async function acquireWorkspaceProviderHost(
  cwd: string,
  options: { projectTrusted: boolean; exclude?: readonly string[] },
): Promise<WorkspaceProviderHostLease> {
  const workspace = canonicalPath(cwd);
  for (;;) {
    const closing = closingRegistry().get(workspace);
    if (!closing) break;
    await closing.catch(() => undefined);
  }
  const hosts = registry();
  let host = hosts.get(workspace);
  if (!host) {
    host = new WorkspaceProviderHost(workspace);
    hosts.set(workspace, host);
  }
  return host.acquire(options.projectTrusted, options.exclude);
}

/** Clear process-shared hosts between isolated tests. */
export function resetWorkspaceProviderHostsForTests(): void {
  registry().clear();
  closingRegistry().clear();
}
