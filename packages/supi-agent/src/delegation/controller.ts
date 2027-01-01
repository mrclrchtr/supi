import type {
  ExtensionContext,
  RetrySettings,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import {
  type AgentRunRegistry,
  createRunConversations,
  type RunBatch,
  type RunBatchOwner,
  RunConversationConflict,
} from "@mrclrchtr/supi-agent-runtime/api";
import { supiProjectTrust } from "@mrclrchtr/supi-core/config";
import { loadAgentConfig } from "../config.ts";
import { preflightDelegationBatch, type ResolvedTask } from "../tool/agent_run/batch-preflight.ts";
import { startDelegationBatchWithAuxiliaryModels } from "../tool/agent_run/batch-runner.ts";
import type {
  BatchTaskResult,
  DelegationBatchHandle,
  DelegationStartOptions,
} from "../tool/agent_run/batch-types.ts";
import type { AgentRunToolParams } from "../tool/agent_run/schema.ts";
import {
  admitMode,
  assertWorktreeRequestsAdmissible,
  beginWithLeases,
  rejection,
  waitForRelease,
} from "./admission.ts";
import { delegationCheckpointFormat } from "./checkpoints.ts";
import { conversationConflict, conversationTasks, listCandidates } from "./conversation-state.ts";
import {
  type CreatedWorktreeSet,
  createRequestedWorktrees,
  worktreeRequestIds,
} from "./created-worktrees.ts";
import {
  resolveWorktreeClaims,
  type WorktreeClaim,
  type WorktreeClaimConflict,
  type WorktreeClaimReservation,
  WorktreeClaimTable,
} from "./worktree-claims.ts";

/** How long a start waits for finishing writers to release the worktrees it needs. */
const FINISHING_CLAIM_WAIT_MS = 60_000;

/** Agent data kept with each session-owned Delegation Batch. */
export interface DelegationBatchData {
  /** Conversation ID by Delegation Task ID. */
  readonly taskConversations: ReadonlyMap<string, string>;
  /** Requested cwd and Shared Worktree choice by Delegation Task ID, shown while a task runs. */
  readonly taskWorkspaces?: ReadonlyMap<string, DelegationTaskWorkspace>;
}

/** Where a Delegation Task's conversation works when not in the parent's cwd. */
export interface DelegationTaskWorkspace {
  readonly cwd?: string;
  readonly sharedWorktree?: true;
}

/** One session-owned Delegation Batch and its launch identity, owned by the runtime. */
export type ManagedBatch = RunBatch<DelegationBatchHandle, DelegationBatchData>;

/**
 * Own Agent admission and Worktree Claims. The runtime manages conversation locks,
 * checkpoint delivery, started batches, Completion Notices, waiting, and Usage.
 */
export class DelegationController {
  readonly #conversationState;
  readonly #claims = new WorktreeClaimTable();
  #reserved = 0;

  constructor(
    readonly registry: AgentRunRegistry,
    readonly batches: RunBatchOwner<DelegationBatchHandle, DelegationBatchData>,
    private readonly parentRetry: () => RetrySettings | undefined,
  ) {
    this.#conversationState = createRunConversations({
      batches,
      format: delegationCheckpointFormat,
      tasks: conversationTasks,
    });
  }

  /** Reconcile checkpoint claims with the raw active branch. */
  reconcile(branch: readonly SessionEntry[], release: boolean, turnEnded?: boolean) {
    this.#conversationState.reconcile(branch, release, turnEnded);
  }

  /** Validate all tasks before starting a session-owned batch. */
  async start(options: DelegationStartOptions): Promise<ManagedBatch> {
    const { params, ctx } = options;
    if (!this.batches.open(ctx)) throw new Error("The delegation session is closed.");
    if (ctx.signal?.aborted) throw new Error("Delegation start canceled.");
    // Bound preflight work by free slots. Recheck after asynchronous setup in #admit.
    this.#assertCapacity(params.tasks.length, ctx);
    // Even a fresh run without a saved checkpoint can be busy or awaiting collection.
    if (params.tasks.some((task) => "continue" in task)) {
      const current = this.#conversationState.inspect(ctx.sessionManager.getBranch());
      for (const task of params.tasks) {
        if (!("continue" in task)) continue;
        const { conversationId } = task.continue;
        const entry = current.get(conversationId);
        if (entry?.activity) throw conversationConflict(conversationId, entry.activity, entry.mode);
      }
    }
    const validated = this.#preflight(params, options);
    if (worktreeRequestIds(params).size === 0) {
      return this.#admit({ options, params, tasks: validated });
    }
    // Validate profiles and capacity before creating worktrees, then preflight again in them.
    assertWorktreeRequestsAdmissible(params, validated);
    // Reject what creation cannot change before paying for checkout and bootstrap: the claims and
    // mode of the other tasks. Each created worktree will be leased.
    const requested = worktreeRequestIds(params);
    const otherClaims = await this.#resolveClaims(
      validated.filter((task) => !requested.has(task.taskId)),
      ctx,
    );
    admitMode(
      params.mode,
      [
        ...otherClaims,
        ...[...requested].map((taskId) => ({ taskId, root: "", kind: "lease" as const })),
      ],
      validated.length,
      ctx,
    );
    if (ctx.signal?.aborted) throw new Error("Delegation start canceled.");
    const created = await createRequestedWorktrees({
      params,
      parentCwd: ctx.cwd,
      bootstrapCommand: loadAgentConfig(ctx.cwd, supiProjectTrust(ctx)).bootstrapCommand,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    }).catch((error: unknown) => {
      if (ctx.signal?.aborted) throw new Error("Delegation start canceled.");
      throw rejection([(error as Error).message]);
    });
    try {
      const tasks = this.#preflight(created.params, options).map((task) => {
        const entry = created.byTask.get(task.taskId);
        return entry ? { ...task, createdWorktree: entry.summary } : task;
      });
      return await this.#admit({ options, params: created.params, tasks, created });
    } catch (error) {
      await created.discard();
      throw error;
    }
  }

  #preflight(params: AgentRunToolParams, options: DelegationStartOptions): ResolvedTask[] {
    const preflight = preflightDelegationBatch(
      params,
      options.catalogue,
      options.ctx,
      options.webTools,
    );
    if ("errors" in preflight) {
      throw new Error(
        `Delegation Batch preflight failed:\n${preflight.errors.map((error) => error.message).join("\n")}`,
      );
    }
    const retry = this.parentRetry();
    if (retry) {
      for (const task of preflight.tasks) {
        // Ambient profiles already load Pi settings for their own working directory.
        if (task.profile.manifest.tools !== "ambient") {
          task.inputs.settingsManager.applyOverrides({ retry });
        }
      }
    }
    return preflight.tasks;
  }

  #assertCapacity(taskCount: number, ctx: ExtensionContext): void {
    const active = this.registry
      .snapshot()
      .runs.filter(
        (run) => run.kind === "Agent Run" && run.active && run.status !== "retrospecting",
      );
    const limit = loadAgentConfig(ctx.cwd, supiProjectTrust(ctx)).maxConcurrentRuns;
    const available = Math.max(0, limit - active.length - this.#reserved);
    if (taskCount > available) {
      const batches = [...new Set(active.map((run) => run.batchId))].slice(0, 4);
      throw new Error(
        `Agent Run capacity exceeded: requested ${taskCount}, available ${available} of ${limit} (${active.length} active, ${this.#reserved} reserved). No tasks started. Submit fewer tasks or wait for capacity. Active batches: ${batches.join(", ") || "none"}.`,
      );
    }
  }

  /**
   * Claim, reserve, and start preflighted tasks. `created` holds the worktrees created for this
   * batch: their leases are already held, and they are discarded when no run starts.
   */
  async #admit(admission: {
    options: DelegationStartOptions;
    params: AgentRunToolParams;
    tasks: readonly ResolvedTask[];
    created?: CreatedWorktreeSet;
  }): Promise<ManagedBatch> {
    const { options, params, tasks, created } = admission;
    const { ctx, callId, onUpdate } = options;
    const preflight = { tasks: [...tasks] };
    const heldLeases = new Map(
      [...(created?.byTask.values() ?? [])].map((entry) => [entry.taskId, entry.workspace.lease]),
    );
    const claims = await this.#resolveClaims(preflight.tasks, ctx);
    if (ctx.signal?.aborted) throw new Error("Delegation start canceled.");
    const mode = admitMode(params.mode, claims, preflight.tasks.length, ctx);
    // The runtime rejects a background batch whose launch is not on the active branch.
    const launchId = this.batches.findLaunch(callId, ctx);
    this.#assertCapacity(preflight.tasks.length, ctx);
    try {
      return await this.#conversationState.startReserved(
        { branch: ctx.sessionManager.getBranch(), targets: tasks },
        async (assertCurrent) => {
          let reservation: WorktreeClaimReservation;
          try {
            reservation = this.#claims.reserve(claims);
          } catch (error) {
            throw rejection([(error as Error).message]);
          }
          this.#reserved += preflight.tasks.length;
          let begun = false;
          return this.batches
            .start({
              callId,
              mode,
              launchId,
              data: {
                taskConversations: new Map(
                  preflight.tasks.map((task) => [task.taskId, task.conversationId]),
                ),
                taskWorkspaces: new Map(
                  preflight.tasks.map((task) => [
                    task.taskId,
                    {
                      ...(task.requestedCwd === undefined ? {} : { cwd: task.requestedCwd }),
                      ...(task.sharedWorktree ? { sharedWorktree: true as const } : {}),
                    },
                  ]),
                ),
              },
              signal: ctx.signal,
              begin: (control) => {
                begun = true;
                return beginWithLeases({
                  claims,
                  reservation,
                  heldLeases,
                  signal: control.signal,
                  start: ({ onTaskDisposed, onDisposed }, handOffRelease) =>
                    startDelegationBatchWithAuxiliaryModels(
                      {
                        params,
                        tasks: preflight.tasks,
                        cwd: ctx.cwd,
                        registry: this.registry,
                        ...(mode === "foreground" ? { signal: ctx.signal, onUpdate } : {}),
                        onTaskResult: (result, batchId) => {
                          reservation.finish(result.taskId);
                          control.taskSettled(batchId);
                        },
                        onTaskDisposed,
                        onDisposed,
                      },
                      () => {
                        if (!control.isOpen() || ctx.signal?.aborted) return false;
                        const branch = ctx.sessionManager.getBranch();
                        if (launchId && !branch.some((entry) => entry.id === launchId)) {
                          throw new Error(
                            "Delegation start canceled because its launch left the active branch.",
                          );
                        }
                        assertCurrent(branch);
                        // From here runs may work in created worktrees; never remove them.
                        created?.keep();
                        handOffRelease();
                        return true;
                      },
                      control.signal,
                    ),
                });
              },
            })
            .catch((error: unknown) => {
              // A start refused before `begin` never reaches the lease owner.
              if (!begun) reservation.release();
              throw error;
            })
            .finally(() => {
              this.#reserved -= preflight.tasks.length;
            });
        },
      );
    } catch (error) {
      if (error instanceof RunConversationConflict) {
        throw conversationConflict(error.conversationId, error.reason, error.mode);
      }
      throw error;
    }
  }

  /**
   * Resolve the batch's Worktree Claims; any conflict rejects the whole batch. When every conflict
   * is with a session claim whose task has already published its result, wait (bounded) for those
   * claims to be released, then resolve again.
   */
  async #resolveClaims(
    tasks: readonly ResolvedTask[],
    ctx: ExtensionContext,
  ): Promise<WorktreeClaim[]> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut: Promise<"timeout"> | undefined;
    let expired = false;
    try {
      for (;;) {
        const resolution = await resolveWorktreeClaims({
          parentCwd: ctx.cwd,
          tasks: tasks.map((task) => ({
            taskId: task.taskId,
            // Shared Worktree tasks neither take nor check claims (ADR 0020).
            readOnly: task.readOnly || task.sharedWorktree === true,
            cwd: task.inputs.cwd,
          })),
          activeClaims: this.#claims.holders(),
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        });
        if ("claims" in resolution) return resolution.claims;
        const finishing = (conflict: WorktreeClaimConflict) =>
          conflict.heldByActiveBatch && this.#claims.finishingHolder(conflict.root) !== undefined;
        if (expired || !resolution.conflicts.every(finishing)) {
          throw rejection(
            resolution.conflicts.map(
              (conflict) =>
                `${conflict.taskId}: ${this.#claims.conflictMessage(conflict.root, conflict.heldBy)}`,
            ),
          );
        }
        const roots = resolution.conflicts.map((conflict) => conflict.root);
        timedOut ??= new Promise((resolve) => {
          timer = setTimeout(() => resolve("timeout"), FINISHING_CLAIM_WAIT_MS);
        });
        // Resolve again on timeout so the rejection names the current holders.
        expired = (await waitForRelease(this.#claims, roots, timedOut, ctx.signal)) === "timeout";
        if (ctx.signal?.aborted) throw new Error("Delegation start canceled.");
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /** Prepare one collection payload, omitting checkpoints already stored or claimed. */
  prepareCheckpointTasks(
    callId: string,
    batch: ManagedBatch,
    ctx: ExtensionContext,
  ): BatchTaskResult[] {
    const results = batch.handle.snapshot().results;
    const delivery = this.#conversationState.deliver({
      callId,
      batch,
      branch: ctx.sessionManager.getBranch(),
      payloads: results.flatMap(({ checkpoint }) =>
        checkpoint
          ? [
              {
                payloadId: checkpoint.checkpointId,
                conversationId: checkpoint.conversationId,
                parentCheckpointId: checkpoint.parentCheckpointId,
              },
            ]
          : [],
      ),
    });
    return results.map((task) => {
      if (!task.checkpoint) return task;
      // Pi tool_result handlers can edit the delivered task in place.
      if (delivery.get(task.checkpoint.checkpointId) === "include") return structuredClone(task);
      const { checkpoint: _checkpoint, ...withoutCheckpoint } = task;
      return withoutCheckpoint;
    });
  }

  /** Confirm stored results, checkpoints, and Usage before labeling a repeated collection. */
  isCollected(batch: ManagedBatch, ctx: ExtensionContext): boolean {
    return (
      this.#conversationState.isCollected(batch, ctx.sessionManager.getBranch()) &&
      batch.handle
        .snapshot()
        .results.every((task) => !task.usage || this.batches.usageReported(batch, task.taskId))
    );
  }

  /** Return list-safe saved/live conversation facts from the active parent branch. */
  conversations(ctx: ExtensionContext): ReturnType<typeof listCandidates> {
    this.batches.open(ctx);
    return listCandidates(this.#conversationState.inspect(ctx.sessionManager.getBranch()));
  }
}
