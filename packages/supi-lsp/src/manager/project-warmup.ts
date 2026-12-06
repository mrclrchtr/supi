// Project warm-up — loads server projects so semantic requests and
// `workspace/symbol` results see them.
// biome-ignore-all lint/style/noExcessiveLinesPerFile: one deep module owns all warm state; splitting the pass from its state would expose that state again.
import * as path from "node:path";
import {
  type CodeRequestControl,
  throwIfCodeRequestInterrupted,
} from "@mrclrchtr/supi-code-runtime/api";
import {
  recordDebugEvent,
  truncateDebugIdentity as truncateIdentity,
} from "@mrclrchtr/supi-core/debug";
import { resolveToolPath as resolveSessionPath, uriToFile } from "@mrclrchtr/supi-core/path";
import * as projectRoots from "@mrclrchtr/supi-core/project";
import type { LspClient } from "../client/client.ts";
import type { ProjectMembership } from "../client/client-typescript-project.ts";
import { getFileScopeDecision } from "../config/tsconfig-scope.ts";
import type { ServerConfig } from "../config/types.ts";
import { type BatchedRequestControl, boundCwd, RequestTimingBatch } from "../debug-telemetry.ts";
import { raceRequestControl } from "../session/readiness.ts";
import { displayRelativeFilePath } from "../summary.ts";
import type { AutomaticLspPathPolicy } from "../workspace-path-policy.ts";
import { clientKey } from "./manager-helpers.ts";
import {
  findWorkspaceSymbolWarmTargets,
  getWorkspaceSymbolWarmPosition,
  isWithinAnyScope,
  limitWorkspaceSymbolWarmRoots,
} from "./manager-workspace-symbol.ts";
import {
  joinWorkspaceSymbolReasons,
  type WorkspaceSymbolCollection,
  workspaceSymbolCoverageGap,
} from "./workspace-symbol-collection.ts";

/** The client surface warm-up uses: identity, capabilities, and probe requests. */
export type WarmupClient = Pick<
  LspClient,
  | "name"
  | "root"
  | "status"
  | "serverCapabilities"
  | "getReady"
  | "documentSymbols"
  | "hover"
  | "projectMembership"
>;

/** What warm-up needs from the route owner. */
export interface ProjectWarmupHost {
  /** Current clients by route key (`clientKey`); a replaced client is no longer current. */
  clients(): ReadonlyMap<string, WarmupClient>;
  /** Configured server for a client name; routes without one are not warmed. */
  serverConfig(serverName: string): Pick<ServerConfig, "rootMarkers" | "fileTypes"> | undefined;
  /** Open a file through its route; `null` when no client could open it. */
  openFile(file: string, control?: CodeRequestControl): Promise<WarmupClient | null>;
  /** Coalesce tracked-file updates until the returned function runs. */
  beginTrackedFilesBatch(): () => void;
  /**
   * A route started (`true`) or stopped (`false`) loading projects in the
   * background; see {@link ProjectWarmup.isLoading}.
   */
  loadingChanged(loading: boolean): void;
}

/** One `workspace/symbol` request that warm-up completes. */
export interface WorkspaceSymbolDemand {
  /**
   * Collect the request's rows from the current clients. Warm-up calls it
   * again after loading projects.
   */
  collect: () => Promise<WorkspaceSymbolCollection>;
  /** Routes the request searches. */
  routeMatches: (client: WarmupClient) => boolean;
  /** Absolute request scopes; rows outside them do not answer the request. */
  scopes?: readonly string[];
  control?: CodeRequestControl;
}

interface WarmPassOptions {
  findWarmTargets: (
    root: string,
    rootMarkers: string[],
    fileTypes: string[],
  ) => Array<{ projectRoot: string; file: string }>;
  collect: () => Promise<WorkspaceSymbolCollection>;
  /** Stop warming once a collection contains a row that answers the request. */
  hasResult: (collection: WorkspaceSymbolCollection) => boolean;
  routeMatches?: (client: WarmupClient) => boolean;
  /** Absolute request scopes, identifying the all-roots pass. */
  scopes?: readonly string[];
  /** The initial rows already answer the request for routes that index their workspace. */
  skipFirstResultRoutes?: boolean;
  /** The caller's rows predate a recorded pass; collect again before returning. */
  initialStale?: boolean;
  control?: CodeRequestControl;
}

interface WarmPassOutcome {
  collection: WorkspaceSymbolCollection | null;
  /** False only when every probe the server classified landed in an inferred project. */
  coverageConfirmed: boolean;
  inferredProbeCount: number;
  /** Coverage limits of all-roots passes: roots past the limit, or a config change during the pass. */
  coverageGaps: string[];
}

/** Coverage limit of an all-roots pass that a project-config change overtook. */
const PROJECT_CONFIG_CHANGED_GAP =
  "Workspace-symbol coverage is limited: a project config changed while projects were loading. Retry to include every project.";

/**
 * Decides when a server has loaded the projects a request needs, and loads
 * them by opening and probing one file per project.
 *
 * Two kinds of warm-up share the probe and the route lifecycle:
 * - Semantic readiness ({@link warmProject}, {@link warmPrimaryProject}):
 *   load the project of one file, or the primary project of a route.
 * - `workspace/symbol` completeness ({@link collectComplete},
 *   {@link startBackground}): a TypeScript server searches only loaded
 *   projects, so a result is complete only after an all-roots pass probed
 *   every project root of the route.
 *
 * The route owner reports restarts, retirement, project-config changes, and
 * shutdown; warm-up then forgets or aborts its state.
 */
export class ProjectWarmup {
  /**
   * Files already probed for workspace-symbol warm-up, with the project
   * membership the server reported. `inferred` probes stay recorded so they
   * are not reopened, but they do not prove project coverage.
   */
  private warmedFiles = new Map<string, ProjectMembership>();
  /**
   * Routes and scopes whose every project root was probed, with the coverage
   * limit that pass left behind (`null` when none).
   */
  private warmedRoutes = new Map<string, string | null>();
  /** In-flight all-roots passes; concurrent queries wait instead of reopening files. */
  private pendingRoutePasses = new Map<string, Promise<void>>();
  /**
   * Background all-roots passes by client key (`clientKey`, not the pass
   * route key); no caller owns them, so shutdown and route restart abort them.
   */
  private backgroundPasses = new Map<
    string,
    /** `loading` turns true once the client is ready and the pass opens files. */
    { abort: AbortController; loading: boolean }
  >();
  /**
   * Advances when a warm-up opens a file on any route. Rows collected across
   * an advance may miss the project that open loaded.
   */
  private loadGeneration = 0;
  /** Advances on a project-config change; a pass that spans one must not be recorded. */
  private projectConfigGeneration = 0;
  /** Project roots whose semantic state was warmed with a readiness probe. */
  private warmedProjects = new Set<string>();
  /** In-flight readiness probes keyed by project key so concurrent callers share one probe. */
  private pendingProjectProbes = new Map<string, Promise<void>>();

  constructor(
    private readonly host: ProjectWarmupHost,
    private readonly options: { cwd: string; policy: AutomaticLspPathPolicy },
  ) {}

  // ── workspace/symbol completeness ─────────────────────────────────

  /**
   * Collect a `workspace/symbol` request and load projects until its rows are
   * complete: every project root of an all-roots route, or the first answering
   * project of another route. A result that warm-up could not confirm carries
   * a coverage gap.
   */
  async collectComplete(demand: WorkspaceSymbolDemand): Promise<WorkspaceSymbolCollection> {
    const { collect, routeMatches, scopes, control } = demand;
    const loadsBefore = this.loadGeneration;
    const initial = await collect();
    // A pass that opened files while these rows were collected may have loaded projects they miss.
    const initialStale = loadsBefore !== this.loadGeneration;
    // Allowed out-of-scope rows do not show that the server knows the scope yet.
    const hasScopedResult = (collection: WorkspaceSymbolCollection) =>
      collection.hasSupport &&
      collection.results.some(
        (result) => !scopes?.length || isWithinAnyScope(uriToFile(result.location.uri), scopes),
      );
    // Rows from a route whose warm-up reached only inferred projects may come
    // from those files alone, so they cannot end the search early.
    const answered = hasScopedResult(initial) && !this.hasInferredOnlyRoute(routeMatches);
    // A route that searches only loaded projects can answer from one project
    // and miss the same name in another, so its rows do not end the search either.
    if (
      !initial.hasSupport ||
      (answered && !initialStale && !this.hasUnconfirmedRoute(routeMatches, scopes))
    ) {
      return initial;
    }

    const warmed = await this.warmUntilResult({
      findWarmTargets: (root, rootMarkers, fileTypes) =>
        findWorkspaceSymbolWarmTargets(root, rootMarkers, fileTypes, {
          policy: this.options.policy,
          scopes,
        }),
      collect,
      hasResult: hasScopedResult,
      routeMatches,
      scopes,
      skipFirstResultRoutes: answered,
      initialStale,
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
    return collection;
  }

  /**
   * Load every project of the routes whose `workspace/symbol` searches only
   * loaded projects, without a query. Runs in the background after startup so
   * the first symbol query finds the projects loaded; a query that arrives
   * during the pass waits for it. Resolves when the pass ends, so startup must
   * not await it. Never rejects.
   */
  async startBackground(): Promise<void> {
    const routes = Array.from(this.host.clients().entries()).filter(
      ([key, client]) => warmsEveryProject(client) && !this.backgroundPasses.has(key),
    );
    await Promise.all(
      routes.map(async ([key, client]) => {
        const warmup = { abort: new AbortController(), loading: false };
        this.backgroundPasses.set(key, warmup);
        const control = { signal: warmup.abort.signal };
        try {
          await client.getReady(control);
          if (this.host.clients().get(key) !== client) return;
          warmup.loading = true;
          this.host.loadingChanged(true);
          await this.warmUntilResult({
            findWarmTargets: (root, rootMarkers, fileTypes) =>
              findWorkspaceSymbolWarmTargets(root, rootMarkers, fileTypes, {
                policy: this.options.policy,
              }),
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
            control,
          });
        } catch {
          // The first symbol query runs the pass when the background one fails or is aborted.
        } finally {
          if (this.backgroundPasses.get(key) === warmup) {
            this.backgroundPasses.delete(key);
            if (warmup.loading) this.host.loadingChanged(false);
          }
        }
      }),
    );
  }

  /** True while a background pass on this route (`clientKey`) opens files. */
  isLoading(routeKey: string): boolean {
    return this.backgroundPasses.get(routeKey)?.loading === true;
  }

  // ── Semantic readiness ────────────────────────────────────────────

  /**
   * Load the project of `files` once per project, probing candidates in order
   * until one lands in a configured project. Concurrent callers share one
   * probe; cancelling `control` stops only this caller's wait.
   *
   * @param options.projectRoot The project the files belong to; defaults to the route root.
   */
  async warmProject(
    client: WarmupClient,
    files: string | readonly string[],
    options: { projectRoot?: string; control?: CodeRequestControl } = {},
  ): Promise<void> {
    const { control } = options;
    if (!this.host.serverConfig(client.name)) return;

    const candidates = (typeof files === "string" ? [files] : files).map((file) =>
      resolveSessionPath(this.options.cwd, file),
    );
    if (!candidates[0]) return;
    const projectKey = projectKeyOf(client.name, options.projectRoot ?? client.root);
    if (this.warmedProjects.has(projectKey)) return;

    const pending = this.pendingProjectProbes.get(projectKey);
    if (pending !== undefined) {
      // The shared probe keeps running for other consumers; only this
      // caller's wait stops when it cancels.
      await raceRequestControl(pending, control);
      return;
    }

    const probe = this.performProjectProbe(client, candidates, projectKey, control);
    this.pendingProjectProbes.set(projectKey, probe);
    try {
      await raceRequestControl(probe, control);
    } finally {
      if (this.pendingProjectProbes.get(projectKey) === probe) {
        this.pendingProjectProbes.delete(projectKey);
      }
    }
  }

  /**
   * Load the route's best-ranked project root: its candidate files are tried
   * in order, so a later one replaces a probe that lands in an inferred
   * project outside the configured program.
   */
  async warmPrimaryProject(client: WarmupClient, control?: CodeRequestControl): Promise<void> {
    const serverConfig = this.host.serverConfig(client.name);
    if (!serverConfig) return;
    const targets = findWorkspaceSymbolWarmTargets(
      client.root,
      serverConfig.rootMarkers,
      serverConfig.fileTypes,
      { policy: this.options.policy },
    );
    const primaryRoot = targets[0]?.projectRoot;
    const files = targets
      .filter((target) => target.projectRoot === primaryRoot)
      .map((target) => target.file);
    if (files.length > 0) await this.warmProject(client, files, { control });
  }

  // ── Lifecycle ─────────────────────────────────────────────────────

  /**
   * Forget everything warmed on a route that is restarting, retiring, or
   * failed, and abort its background pass so it stops opening files.
   */
  forgetRoute(serverName: string, root: string): void {
    this.abortBackground(clientKey(serverName, root));
    const prefix = projectKeyOf(serverName, root);
    const underRoute = (key: string) => key === prefix || key.startsWith(`${prefix}${path.sep}`);
    for (const key of Array.from(this.warmedFiles.keys())) {
      if (underRoute(key)) this.warmedFiles.delete(key);
    }
    for (const key of Array.from(this.warmedRoutes.keys())) {
      if (key.startsWith(`${prefix}\0`)) this.warmedRoutes.delete(key);
    }
    for (const key of Array.from(this.warmedProjects)) {
      if (underRoute(key)) this.warmedProjects.delete(key);
    }
    for (const key of Array.from(this.pendingProjectProbes.keys())) {
      if (underRoute(key)) this.pendingProjectProbes.delete(key);
    }
  }

  /** Abort the background pass on one route (`clientKey`), or on every route. */
  abortBackground(routeKey?: string): void {
    const keys = routeKey === undefined ? Array.from(this.backgroundPasses.keys()) : [routeKey];
    for (const key of keys) {
      this.backgroundPasses.get(key)?.abort.abort();
      this.backgroundPasses.delete(key);
    }
  }

  /**
   * A project config was added or changed: it can add a root that no pass
   * probed, so recorded passes no longer prove coverage, and a pass that is
   * running now must not be recorded.
   */
  projectConfigChanged(): void {
    this.warmedRoutes.clear();
    this.projectConfigGeneration++;
  }

  /** Drop all warm state at shutdown; call {@link abortBackground} first. */
  clear(): void {
    this.warmedFiles.clear();
    this.warmedRoutes.clear();
    this.pendingRoutePasses.clear();
    this.warmedProjects.clear();
    this.pendingProjectProbes.clear();
  }

  // ── Internals ─────────────────────────────────────────────────────

  /** True when a matching route has inferred warm-up probes and no other probe. */
  private hasInferredOnlyRoute(routeMatches: (client: WarmupClient) => boolean): boolean {
    return Array.from(this.host.clients().values()).some((client) => {
      if (!routeMatches(client)) return false;
      const prefix = projectKeyOf(client.name, client.root);
      let inferred = false;
      for (const [key, membership] of this.warmedFiles) {
        if (key !== prefix && !key.startsWith(`${prefix}${path.sep}`)) continue;
        if (membership !== "inferred") return false;
        inferred = true;
      }
      return inferred;
    });
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: warm-up coordinates client/project iteration, targeted semantic nudges, and early-return queries in one place.
  private async warmUntilResult(options: WarmPassOptions): Promise<WarmPassOutcome> {
    const { findWarmTargets, collect, hasResult, routeMatches, control } = options;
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

    const warmClients = this.warmClients(routeMatches, options.skipFirstResultRoutes === true);
    for (const client of warmClients) {
      const allRoots = warmsEveryProject(client);
      if (!allRoots && collectionStale) {
        latestCollection = await collect();
        collectionStale = false;
        if (hasResult(latestCollection)) return outcome();
      }
      const serverConfig = this.host.serverConfig(client.name);
      if (!serverConfig) continue;

      const pass = allRoots
        ? await this.joinOrBeginRoutePass(client, options.scopes, control)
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
          const fileKey = projectKeyOf(client.name, target.file);
          const previous = this.warmedFiles.get(fileKey);
          if (previous === "inferred") {
            routeInferredProbes++;
            inferredProbeCount++;
            continue;
          }
          if (previous !== undefined) {
            coveredRoots.add(target.projectRoot);
            continue;
          }

          const membership = await this.probeWarmFile(client.name, target.file, {
            control,
            requestTimings: allRoots ? timing.requestTimings : undefined,
          });
          if (membership === null) {
            failedProbes++;
            continue;
          }
          this.warmedFiles.set(fileKey, membership);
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
          latestCollection = await collect();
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
        this.warmedRoutes.set(pass.routeKey, rootLimitGap);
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
      latestCollection = await collect();
    }
    // A completed-empty retry replaces an earlier failure too.
    return outcome();
  }

  /**
   * Routes to warm for a symbol query. All-roots routes go first so a
   * first-result route cannot end the search before them.
   */
  private warmClients(
    routeMatches: ((client: WarmupClient) => boolean) | undefined,
    skipFirstResultRoutes: boolean,
  ): WarmupClient[] {
    const clients = Array.from(this.host.clients().values()).filter(
      (client) =>
        (!routeMatches || routeMatches(client)) &&
        client.status === "running" &&
        Boolean(client.serverCapabilities?.workspaceSymbolProvider) &&
        this.host.serverConfig(client.name) !== undefined,
    );
    const allRoots = clients.filter((client) => warmsEveryProject(client));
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
  private async joinOrBeginRoutePass(
    client: WarmupClient,
    scopes: readonly string[] | undefined,
    control?: CodeRequestControl,
  ): Promise<
    { waited: boolean; recorded: string | null } | { routeKey: string; finish: () => void }
  > {
    const routeKey = routePassKey(client, scopes);
    let waited = false;
    for (
      let running = this.pendingRoutePasses.get(routeKey);
      running !== undefined;
      running = this.pendingRoutePasses.get(routeKey)
    ) {
      waited = true;
      await raceRequestControl(running, control);
    }
    const recorded = this.recordedRoutePass(client, scopes);
    if (recorded !== undefined) return { waited, recorded };

    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.pendingRoutePasses.set(routeKey, pending);
    // The pass opens one file per project root; publish their tracking once.
    const endTrackedFilesBatch = this.host.beginTrackedFilesBatch();
    return {
      routeKey,
      finish: () => {
        endTrackedFilesBatch();
        if (this.pendingRoutePasses.get(routeKey) === pending) {
          this.pendingRoutePasses.delete(routeKey);
        }
        release();
      },
    };
  }

  /** The recorded all-roots pass for these scopes; an unscoped pass covers every scope. */
  private recordedRoutePass(
    client: WarmupClient,
    scopes?: readonly string[],
  ): string | null | undefined {
    const key = routePassKey(client, scopes);
    return this.warmedRoutes.has(key)
      ? this.warmedRoutes.get(key)
      : this.warmedRoutes.get(routePassKey(client));
  }

  /** True when a matching route still needs an all-roots pass or carries its coverage limit. */
  private hasUnconfirmedRoute(
    routeMatches: (client: WarmupClient) => boolean,
    scopes?: readonly string[],
  ): boolean {
    return Array.from(this.host.clients().values()).some(
      (client) =>
        routeMatches(client) &&
        client.status === "running" &&
        Boolean(client.serverCapabilities?.workspaceSymbolProvider) &&
        warmsEveryProject(client) &&
        this.recordedRoutePass(client, scopes) !== null,
    );
  }

  /**
   * Open one warm-up file and report the project the server placed it in;
   * `null` when the file could not be opened or probed. With
   * `probe.requestTimings`, the probe's completed requests are added to that
   * batch.
   */
  private async probeWarmFile(
    serverName: string,
    file: string,
    probe: { control?: CodeRequestControl; requestTimings?: RequestTimingBatch },
  ): Promise<ProjectMembership | null> {
    const { control, requestTimings } = probe;
    const openedClient = await this.host.openFile(file, control);
    if (!openedClient) {
      this.recordWarmProbeEvent(serverName, file, "open-failed", control);
      return null;
    }
    this.loadGeneration++;
    // A cancelled pass must not mark projects warmed on its way out.
    throwIfCodeRequestInterrupted(control);
    const requestControl: BatchedRequestControl | undefined = requestTimings
      ? { ...control, requestTimings }
      : control;
    if (!(await probeDocumentSymbols(openedClient, file, requestControl))) {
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
      getFileScopeDecision(file, this.options.cwd).status === "excluded";
    const membership = excluded ? "inferred" : reported;
    // An all-roots pass counts its loaded roots in the `warm-pass` summary.
    if (!requestTimings || membership === "inferred") {
      this.recordWarmProbeEvent(serverName, file, excluded ? "excluded" : membership, control);
    }
    return membership;
  }

  /**
   * Probe candidates in order until one loads a non-inferred project.
   * The project is marked warmed after any successful probe so files that
   * really sit in inferred projects are not reprobed on every request.
   */
  private async performProjectProbe(
    client: WarmupClient,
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
      if (this.host.clients().get(key) !== client) return;
      const openedClient = await this.host.openFile(resolvedFile);
      if (!openedClient || openedClient !== client || this.host.clients().get(key) !== client) {
        continue;
      }
      const available = await probeDocumentSymbols(openedClient, resolvedFile, sharedControl);
      if (!available) continue;
      warmed = true;
      if (index === candidates.length - 1) break;
      const membership = await openedClient.projectMembership(resolvedFile, sharedControl);
      if (membership !== "inferred") break;
    }
    if (warmed && this.host.clients().get(key) === client) {
      this.warmedProjects.add(projectKey);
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
        cwd: boundCwd(this.options.cwd),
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
        cwd: boundCwd(this.options.cwd),
        data: {
          server: truncateIdentity(serverName),
          file: truncateIdentity(displayRelativeFilePath(file, this.options.cwd)),
          outcome,
        },
      });
    } catch {
      // Warm-up telemetry must never change query behavior.
    }
  }
}

/**
 * True for routes whose `workspace/symbol` searches only loaded projects.
 * Other servers index their workspace, so one answering row is enough.
 */
function warmsEveryProject(client: WarmupClient): boolean {
  return client.name === "typescript";
}

function projectKeyOf(serverName: string, projectRoot: string): string {
  return `${serverName}:${path.resolve(projectRoot)}`;
}

/**
 * Identity of one all-roots pass. A scope that contains the route root
 * selects every project root, so it shares the unscoped pass: `code_find`
 * passes the workspace root as its default scope, symbol targets pass none.
 */
function routePassKey(client: WarmupClient, scopes?: readonly string[]): string {
  const root = path.resolve(client.root);
  const prefix = `${client.name}:${root}`;
  const narrowing = scopes?.some((scope) => projectRoots.isWithinOrEqual(scope, root))
    ? []
    : [...(scopes ?? [])];
  return `${prefix}\0${narrowing.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join("\0")}`;
}

/** Request document symbols, then hover one symbol so the server builds its program. */
async function probeDocumentSymbols(
  client: WarmupClient,
  file: string,
  control?: CodeRequestControl,
): Promise<boolean> {
  const symbols = control
    ? await client.documentSymbols(file, control)
    : await client.documentSymbols(file);
  if (symbols.kind === "unavailable") return false;
  const hoverPosition = getWorkspaceSymbolWarmPosition(symbols.data);
  if (hoverPosition) {
    if (control) await client.hover(file, hoverPosition, control);
    else await client.hover(file, hoverPosition);
  }
  return true;
}
