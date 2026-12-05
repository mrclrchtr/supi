/**
 * Workspace code-intelligence session.
 *
 *
 * Per-workspace module that owns session-scoped state (targets, plans,
 * Capability Warnings) and provides typed workflow methods for all
 * public code_* tools. Tool executors receive this session explicitly
 * through their execution context; the session centralizes provider
 * access, target resolution, plan management, and readiness policy.
 *
 * The session does NOT own the shared capability broker in
 * @mrclrchtr/supi-code-runtime — it reads from it. It does NOT
 * render markdown or manage TUI state — executors and rendering
 * modules keep that.
 *
 * @mrclrchtr/supi-code-intelligence — internal, not exported via api.ts
 */

import { realpathSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type {
  ReadToolDetails,
  SessionEntry,
  ToolResultEvent,
} from "@earendil-works/pi-coding-agent";
import { supiProjectTrustFor } from "@mrclrchtr/supi-core/config";
import {
  type AutomaticLspPathPolicy,
  createDefaultAutomaticLspPathPolicy,
  type LspRuntimeController,
} from "@mrclrchtr/supi-lsp/api";
import {
  createLspMaintenanceState,
  type LspMaintenanceState,
} from "../substrate/lsp/source-tracking.ts";
import { type CapabilityAdapter, WorkspaceCapabilityAdapter } from "./capability-adapter.ts";
import type { FindWorkflowInput, FindWorkflowOutcome } from "./find-types.ts";
import { runFindWorkflow } from "./find-workflow.ts";
import type { GraphWorkflowInput, GraphWorkflowOutcome } from "./graph-types.ts";
import { runGraphWorkflow } from "./graph-workflow.ts";
import type {
  HealthRefreshAttempt,
  HealthWorkflowInput,
  HealthWorkflowOutcome,
} from "./health-types.ts";
import { runHealthWorkflow } from "./health-workflow.ts";
import { parseResolveRequest } from "./input/common.ts";
import type { InspectWorkflowInput, InspectWorkflowOutcome } from "./inspect-types.ts";
import { runInspectWorkflow } from "./inspect-workflow.ts";
import type { OrientationWorkflowInput, OrientationWorkflowOutcome } from "./orientation-types.ts";
import { runOrientationWorkflow } from "./orientation-workflow.ts";
import { getPlan, type RefactorPlan, removePlan, storePlan } from "./refactor-plans.ts";
import type {
  RefactorApplyWorkflowInput,
  RefactorApplyWorkflowOutcome,
  RefactorPlanWorkflowInput,
  RefactorPlanWorkflowOutcome,
} from "./refactor-types.ts";
import { runRefactorApplyWorkflow, runRefactorPlanWorkflow } from "./refactor-workflow.ts";
import type { ResolveTargetInput, TargetInput } from "./target-input.ts";
import {
  getWorkflowTarget,
  registerWorkflowTarget,
  type TargetLookupResult,
  type TargetRegistrationInput,
  type TargetRegistrationOutput,
  type TargetStoreEntry,
} from "./target-store.ts";
import {
  resolveTargetWorkflow,
  type TargetWorkflowOutcome,
  type TargetWorkflowPolicy,
} from "./target-workflow.ts";
import { reportProgress, throwIfAborted, type WorkflowControl } from "./workflow-control.ts";

// ── Re-export types consumed by callers ───────────────────────────────

export type { CapabilityAdapter } from "./capability-adapter.ts";
export type {
  FindMode,
  FindWorkflowData,
  FindWorkflowInput,
  FindWorkflowOutcome,
} from "./find-types.ts";
export type {
  GraphRelationKind,
  GraphSection,
  GraphWorkflowInput,
  GraphWorkflowOutcome,
  RequestedGraphRelation,
} from "./graph-types.ts";
export type {
  HealthData,
  HealthSection,
  HealthWorkflowInput,
  HealthWorkflowOutcome,
} from "./health-types.ts";
export type {
  InspectResultData,
  InspectWorkflowInput,
  InspectWorkflowOutcome,
} from "./inspect-types.ts";
export type {
  OrientationFocusInput,
  OrientationWorkflowInput,
  OrientationWorkflowOutcome,
} from "./orientation-types.ts";
export type { RefactorPlan } from "./refactor-plans.ts";
export type {
  PublicSourceRange,
  RefactorApplyWorkflowInput,
  RefactorApplyWorkflowOutcome,
  RefactorOperationInput,
  RefactorPlanWorkflowInput,
  RefactorPlanWorkflowOutcome,
} from "./refactor-types.ts";
export type {
  GraphTargetInput,
  OrientationTargetInput,
  RefactorTargetInput,
  ResolveTargetInput,
  SourcePointInput,
  SymbolTargetInput,
  TargetInput,
  TargetSymbolKind,
} from "./target-input.ts";
export type {
  TargetLookupResult,
  TargetRegistrationInput,
  TargetRegistrationOutput,
  TargetStoreEntry,
} from "./target-store.ts";
export type { TargetWorkflowOutcome, TargetWorkflowPolicy } from "./target-workflow.ts";
export type { WorkflowControl, WorkflowProgressEvent } from "./workflow-control.ts";

// ── Session class ─────────────────────────────────────────────────────

/**
 * Per-cwd workspace code-intelligence session.
 *
 * Owns session-scoped state and provides centralized methods for
 * provider access, target resolution, plan management, and readiness
 * policy. Lifecycle modules attach controller references.
 */
export class WorkspaceCodeIntelligenceSession {
  /** Canonical workspace directory for this session. */
  readonly cwd: string;

  /** Injected capability adapter — two adapters (production/test) justify the seam. */
  readonly #capability: CapabilityAdapter;

  /** Whether the hidden architecture overview has been injected. */
  #hasInjectedOverview = false;
  /** Pinned overview setting; null until resolved once per session. */
  #overviewEnabled: boolean | null = null;

  /** Most recent explicit diagnostic refresh attempt, including its established outcome. */
  #lastHealthRefreshAttempt: HealthRefreshAttempt | null = null;

  /** Session-scoped workflow target storage (targetId → entry). */
  readonly #workflowTargets = new Map<string, TargetStoreEntry>();

  /** Session-scoped refactor plan storage (planId → plan). */
  readonly #refactorPlans = new Map<string, RefactorPlan>();

  /** Absolute instruction files already loaded by Pi's native context-file mechanism. */
  readonly #nativeInstructionPaths = new Set<string>();

  /** Absolute directories whose instruction files were already surfaced by code_orientation. */
  readonly #surfacedInstructionDirs = new Set<string>();

  /** Absolute files the agent read in full with `read` since the latest compaction. */
  readonly #fullyReadPaths = new Set<string>();

  /**
   * Optional LSP controller reference — attached by LSP lifecycle module
   * for Capability Warning evaluation and server management.
   */
  #lspController: LspRuntimeController | null = null;

  /** Typed sentinel, source-baseline, and created-source queue state. */
  #maintenanceState: LspMaintenanceState = createLspMaintenanceState();

  /** Pi's trust decision for the project; project SuPi config also needs a saved decision. */
  #projectTrusted = false;

  /** Global config home for hermetic config reads; undefined uses os.homedir(). */
  #homeDir: string | undefined;
  #gradleObserver: import("../analysis/gradle/types.ts").GradleObserver | undefined;

  /** One automatic exclusion snapshot shared by this session's broad searches. */
  #automaticPathPolicy: AutomaticLspPathPolicy | null = null;

  constructor(cwd: string, capability?: CapabilityAdapter) {
    this.cwd = cwd;
    this.#capability = capability ?? new WorkspaceCapabilityAdapter();
  }

  /** Record whether project-local configuration may be read for this session. */
  setProjectTrusted(trusted: boolean): void {
    this.#projectTrusted = trusted;
  }

  /** Record the global-config home used for session config reads. */
  setHomeDir(homeDir?: string): void {
    this.#homeDir = homeDir;
  }

  /** Attach the lifecycle-owned automatic exclusion snapshot to this session. */
  setAutomaticPathPolicy(policy: AutomaticLspPathPolicy | null): void {
    this.#automaticPathPolicy = policy;
  }

  /** Attach lifecycle-owned LSP state without exposing it to Tool adapters. */
  attachLspController(controller: LspRuntimeController | null): void {
    this.#lspController = controller;
  }

  /**
   * Seed the sentinel snapshot from lifecycle-owned state after session start.
   * Called by the extension entry point after LSP initialization.
   */
  seedSentinelSnapshot(snapshot: Map<string, number>): void {
    this.#maintenanceState = createLspMaintenanceState(snapshot);
  }

  /** Restore overview state from the active session branch. */
  restoreOverviewInjection(injected = true): void {
    this.#hasInjectedOverview = injected;
  }

  /**
   * Pin the overview setting resolved once per session. The first resolution
   * wins; later config changes never toggle the setting mid-session.
   */
  setOverviewEnabledOnce(enabled: boolean): void {
    this.#overviewEnabled ??= enabled;
  }

  /** Whether the overview setting has been pinned for this session. */
  hasPinnedOverview(): boolean {
    return this.#overviewEnabled !== null;
  }

  /** Atomically claim first-turn overview injection for this workspace session. */
  claimOverviewInjection(): boolean {
    if (this.#overviewEnabled === false || this.#hasInjectedOverview) return false;
    this.#hasInjectedOverview = true;
    return true;
  }

  // ── Target workflow (deep seam) ───────────────────────────────────

  /**
   * Resolve target input into an immutable resolved target.
   *
   * This is the deep module interface. Tool executors use it instead of
   * bypassing session policy through one-off target adapters. Returns typed
   * outcomes — no markdown and no mutated parameters.
   */
  async resolveTarget(
    input: TargetInput,
    policy: TargetWorkflowPolicy,
  ): Promise<TargetWorkflowOutcome> {
    return resolveTargetWorkflow(input, policy, this.targetWorkflowDeps());
  }

  /** Resolve one public target source and register its session-scoped handle. */
  async resolve(
    input: { readonly target: ResolveTargetInput; readonly maxResults?: number },
    control?: WorkflowControl,
  ): Promise<TargetWorkflowOutcome> {
    const parsed = parseResolveRequest(input);
    if (parsed.kind === "invalid-input") return parsed;
    const request = parsed.value;
    throwIfAborted(control);
    reportProgress(control, {
      intent: "resolve",
      phase: "target",
      message: "Resolving target evidence",
    });
    const outcome = await resolveTargetWorkflow(
      request.target,
      {
        fileLevelAllowed: true,
        nameAnchorRequired: false,
        maxResults: request.maxResults,
      },
      this.targetWorkflowDeps(),
      control,
    );
    throwIfAborted(control);
    return outcome;
  }

  /** Collect evidence-backed workspace health facts. */
  async health(
    input: HealthWorkflowInput,
    control?: WorkflowControl,
  ): Promise<HealthWorkflowOutcome> {
    return runHealthWorkflow(
      input,
      {
        cwd: this.cwd,
        capability: this.#capability,
        lspController: this.#lspController,
        projectTrusted: this.#projectTrusted,
        homeDir: this.#homeDir,
        automaticPathPolicy: this.#automaticPathPolicy ?? undefined,
        lastRefreshAttempt: this.#lastHealthRefreshAttempt,
        trackRefreshAttempt: (attempt) => {
          this.#lastHealthRefreshAttempt = attempt;
        },
        maintenanceState: this.#maintenanceState,
        updateMaintenanceState: (state) => {
          this.#maintenanceState = state;
        },
      },
      control,
    );
  }

  /** Search one explicit structural or semantic substrate. */
  async find(input: FindWorkflowInput, control?: WorkflowControl): Promise<FindWorkflowOutcome> {
    let automaticPathPolicy: AutomaticLspPathPolicy;
    try {
      automaticPathPolicy = this.#automaticPathPolicy ??= createDefaultAutomaticLspPathPolicy(
        this.cwd,
        {
          trust: supiProjectTrustFor(this.cwd, this.#projectTrusted, { homeDir: this.#homeDir }),
          homeDir: this.#homeDir,
        },
      );
    } catch (error) {
      return {
        kind: "unavailable",
        reason: error instanceof Error ? error.message : String(error),
      };
    }
    return runFindWorkflow(
      input,
      { cwd: this.cwd, capability: this.#capability, automaticPathPolicy },
      control,
    );
  }

  /** Attach this profile's separately authorized Gradle observation boundary. */
  setGradleObserver(observer: import("../analysis/gradle/types.ts").GradleObserver): void {
    this.#gradleObserver = observer;
  }

  /** Orient around the workspace or one exact focus. */
  async orient(
    input: OrientationWorkflowInput,
    control?: WorkflowControl,
  ): Promise<OrientationWorkflowOutcome> {
    return runOrientationWorkflow(
      input,
      {
        ...this.targetWorkflowDeps(),
        nativeInstructionPaths: this.#nativeInstructionPaths,
        fullyReadPaths: this.#fullyReadPaths,
        surfacedInstructionDirs: this.#surfacedInstructionDirs,
        gradleObserver: this.#gradleObserver,
        projectTrusted: this.#projectTrusted,
        homeDir: this.#homeDir,
      },
      control,
    );
  }

  /** Plan one precise semantic refactor without mutating files. */
  async planRefactor(
    input: RefactorPlanWorkflowInput,
    control?: WorkflowControl,
  ): Promise<RefactorPlanWorkflowOutcome> {
    return runRefactorPlanWorkflow(input, this.refactorWorkflowDeps(), control);
  }

  /** Revalidate and apply one stored refactor plan. */
  async applyRefactor(
    input: RefactorApplyWorkflowInput,
    control?: WorkflowControl,
  ): Promise<RefactorApplyWorkflowOutcome> {
    return runRefactorApplyWorkflow(input, this.refactorWorkflowDeps(), control);
  }

  /** Inspect one exact source point with available semantic and structural evidence. */
  async inspect(
    input: InspectWorkflowInput,
    control?: WorkflowControl,
  ): Promise<InspectWorkflowOutcome> {
    return runInspectWorkflow(input, { cwd: this.cwd, capability: this.#capability }, control);
  }

  /** Collect evidence-backed relations for one exact target. */
  async graph(input: GraphWorkflowInput, control?: WorkflowControl): Promise<GraphWorkflowOutcome> {
    return runGraphWorkflow(input, this.targetWorkflowDeps(), control);
  }

  private refactorWorkflowDeps() {
    return {
      ...this.targetWorkflowDeps(),
      storePlan: (plan: RefactorPlan) => this.#storePlan(plan),
      getPlan: (id: string) => this.#getPlan(id),
      removePlan: (id: string) => this.#removePlan(id),
    };
  }

  private targetWorkflowDeps() {
    return {
      cwd: this.cwd,
      capability: this.#capability,
      lookupTargetId: (id: string) => this.#lookupTargetId(id),
      registerTarget: (input: TargetRegistrationInput) => this.#registerTarget(input),
    };
  }

  // ── Instruction-file state ───────────────────────────────────────

  /** Remember instruction/context file paths already loaded by Pi natively. */
  captureNativeInstructionPaths(files: Array<{ path: string }>): void {
    for (const file of files) this.#nativeInstructionPaths.add(this.#realPath(file.path));
  }

  /**
   * Record a model-issued `read` that returned a whole file, so code_orientation
   * does not embed it again as an instruction file until the next compaction.
   * Reads issued by another tool (e.g. a codemode script) are ignored: their
   * results reach only the calling tool, not the model, and are not in the
   * transcript used for branch reconstruction.
   */
  recordToolResult(event: ToolResultEvent): void {
    if (event.toolName !== "read" || event.parentToolCallId !== undefined) return;
    if (isFullRead(event.input, event.isError, event.details))
      this.#markFileReadInFull(event.input.path);
  }

  #markFileReadInFull(filePath: string): void {
    this.#fullyReadPaths.add(this.#realPath(filePath));
  }

  // Resolve like Pi's read tool (`@` prefix, `~`), then to the real path so
  // dedup aligns with the realpath-aware lookup in findInstructionFilesForDirectory.
  #realPath(filePath: string): string {
    const unprefixed = filePath.replace(/^@/, "");
    const expanded =
      unprefixed === "~" || unprefixed.startsWith("~/")
        ? path.join(os.homedir(), unprefixed.slice(1))
        : unprefixed;
    const resolved = path.resolve(this.cwd, expanded);
    try {
      return path.resolve(realpathSync(resolved));
    } catch {
      return resolved;
    }
  }

  /** Mark directory-local instruction files as surfaced after a successful orientation render. */
  markInstructionDirsSurfaced(directories: string[]): void {
    for (const directory of directories) {
      this.#surfacedInstructionDirs.add(path.resolve(this.cwd, directory));
    }
  }

  /** Clear instruction-file dedup state (surfaced directories, full reads) after compaction. */
  resetInstructionDedup(): void {
    this.#surfacedInstructionDirs.clear();
    this.#fullyReadPaths.clear();
  }

  /** Reconstruct surfaced instruction directories from branch tool-result details after compaction. */
  reconstructInstructionState(branch: SessionEntry[]): void {
    this.#surfacedInstructionDirs.clear();
    this.#fullyReadPaths.clear();
    const entries = entriesAfterLatestCompaction(branch);
    for (const entry of entries) {
      for (const directory of extractInstructionDirectories(entry)) {
        this.#surfacedInstructionDirs.add(path.resolve(this.cwd, directory));
      }
    }
    for (const filePath of extractFullReadPaths(entries)) this.#markFileReadInFull(filePath);
  }

  // ── Private session stores ───────────────────────────────────────

  #lookupTargetId(targetId: string): TargetLookupResult {
    return getWorkflowTarget(this.#workflowTargets, targetId);
  }

  #registerTarget(input: TargetRegistrationInput): TargetRegistrationOutput {
    return registerWorkflowTarget(this.#workflowTargets, this.cwd, input);
  }

  #storePlan(plan: RefactorPlan): string {
    return storePlan(this.#refactorPlans, plan);
  }

  #getPlan(id: string): RefactorPlan | undefined {
    return getPlan(this.#refactorPlans, id);
  }

  #removePlan(id: string): void {
    removePlan(this.#refactorPlans, id);
  }

  // ── Cleanup ───────────────────────────────────────────────────────

  /** Clear all session-scoped stores. */
  clearStores(): void {
    this.#refactorPlans.clear();
    this.#workflowTargets.clear();
    this.#surfacedInstructionDirs.clear();
    this.#fullyReadPaths.clear();
    this.#nativeInstructionPaths.clear();
    this.#maintenanceState = createLspMaintenanceState();
    this.#lspController = null;
    this.#automaticPathPolicy = null;
    this.#projectTrusted = false;
    this.#gradleObserver = undefined;
  }
}

function entriesAfterLatestCompaction(branch: SessionEntry[]): SessionEntry[] {
  let start = 0;
  for (let i = 0; i < branch.length; i++) {
    if (branch[i]?.type === "compaction") start = i + 1;
  }
  return branch.slice(start);
}

function extractInstructionDirectories(entry: SessionEntry): string[] {
  if (entry.type !== "message" || entry.message.role !== "toolResult") return [];
  if (entry.message.toolName !== "code_orientation") return [];

  const details = entry.message.details as
    | {
        type?: string;
        data?: {
          instructions?: {
            files?: Array<{
              directory?: unknown;
              truncated?: unknown;
              exceedsOutputLimit?: unknown;
            }>;
          };
        };
      }
    | undefined;
  if (details?.type !== "context") return [];

  const files = details.data?.instructions?.files;
  if (!Array.isArray(files)) return [];

  // Same rule as the live path in code_orientation/execute.ts.
  return files
    .filter((file) => file.truncated !== true || file.exceedsOutputLimit === true)
    .map((file) => file.directory)
    .filter((directory): directory is string => typeof directory === "string");
}

/**
 * Whether a `read` call returned the whole file: no `offset`/`limit`, no error,
 * and no output truncation.
 */
function isFullRead(
  input: Record<string, unknown> | undefined,
  isError: boolean,
  details: unknown,
): input is { path: string } {
  if (isError || typeof input?.path !== "string") return false;
  if (input.offset !== undefined || input.limit !== undefined) return false;
  return (details as ReadToolDetails | undefined)?.truncation?.truncated !== true;
}

function extractFullReadPaths(entries: SessionEntry[]): string[] {
  const calls = new Map<string, Record<string, unknown>>();
  const paths: string[] = [];
  for (const entry of entries) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role === "assistant") collectReadCalls(message.content, calls);
    if (message.role !== "toolResult" || message.toolName !== "read") continue;
    const input = calls.get(message.toolCallId);
    if (isFullRead(input, message.isError, message.details)) paths.push(input.path);
  }
  return paths;
}

function collectReadCalls(
  content: ReadonlyArray<{ type: string; id?: string; name?: string; arguments?: unknown }>,
  calls: Map<string, Record<string, unknown>>,
): void {
  for (const item of content) {
    if (item.type !== "toolCall" || item.name !== "read" || typeof item.id !== "string") continue;
    calls.set(item.id, item.arguments as Record<string, unknown>);
  }
}
