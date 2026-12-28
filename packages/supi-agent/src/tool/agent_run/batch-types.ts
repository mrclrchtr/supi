import type { ModelThinkingLevel, Usage } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type {
  AgentRunAuxiliaryModelSnapshot,
  AgentRunProgress,
  AgentRunRegistry,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { ChildWebToolProvision } from "@mrclrchtr/supi-core/session";
import type { DelegationCheckpoint } from "../../delegation/checkpoints.ts";
import type { ProfileCatalogue } from "../../types.ts";
import type { ResolvedTask } from "./batch-preflight.ts";
import type { AgentConversationView, ConversationTaskMetadata } from "./conversation-view.ts";
import type { AgentRunToolParams } from "./schema.ts";

/** Inputs for starting one session-owned Delegation Batch. */
export interface DelegationStartOptions {
  params: AgentRunToolParams;
  catalogue: ProfileCatalogue;
  ctx: ExtensionContext;
  /** Session-provided Web tools captured once for this invocation. */
  webTools?: ChildWebToolProvision;
  callId: string;
  onUpdate?: (state: BatchProgressState) => void;
}

/** Per-task status tracked during live Delegation Batch execution. */
export type BatchTaskStatus = Exclude<AgentRunProgress["status"], "retrospecting">;

/** Live progress for one Delegation Task. */
export interface BatchTaskProgress {
  taskId: string;
  profileId: string;
  conversationId: string;
  conversationLabel: string;
  status: BatchTaskStatus;
  turns: number;
  toolUses: number;
  usage?: Usage;
  recentActivity?: readonly string[];
  modelId?: string;
  thinkingLevel?: ModelThinkingLevel;
}

/** Live progress for one Delegation Batch. */
export interface BatchProgressState {
  tasks: readonly BatchTaskProgress[];
  completedCount: number;
  totalCount: number;
}

/** Facts about a worktree `agent_run` created for a writer; it is kept after the run. */
export interface CreatedWorktreeSummary {
  branch: string;
  baseCommit: string;
  /** True when the parent's worktree had uncommitted changes the new worktree does not contain. */
  parentUncommitted: boolean;
}

/** Public view of one Delegation Task outcome. */
export interface BatchTaskResult {
  taskId: string;
  profileId: string;
  conversationId: string;
  conversationLabel: string;
  checkpoint?: DelegationCheckpoint;
  status: BatchTaskStatus;
  /** Model-facing final assistant text, capped. */
  finalText?: string;
  /** Human-facing final assistant text, capped. */
  finalTextFull?: string;
  humanTruncated: boolean;
  modelTruncated: boolean;
  /** Private temporary file with the complete final text, present when the model lane cut it. */
  fullTextPath?: string;
  usage?: Usage;
  /** Usage left for Pi after model attribution; null if fully recorded. */
  toolUsage?: Usage | null;
  /** Failure stage for a non-success outcome. */
  failureCode?: string;
  /** Working directory of a mutation-capable task, reported so the parent can inspect its changes. */
  workingDirectory?: string;
  /** The writer ran in the Shared Worktree, next to the caller. */
  sharedWorktree?: true;
  /** The Agent Workspace `agent_run` created for this task, when it requested `new.worktree`. */
  createdWorktree?: CreatedWorktreeSummary;
  /** Canonical provider-error summary; never raw errors or provider response content. */
  failureSummary?: string;
  turns: number;
  toolUses: number;
  modelId?: string;
  thinkingLevel?: ModelThinkingLevel;
  taskMetadata?: ConversationTaskMetadata;
  conversationView?: AgentConversationView;
}

/** Final outcome of one Delegation Batch. Results follow input task order. */
export interface DelegationBatchOutcome {
  results: BatchTaskResult[];
  aggregateUsage?: Usage;
  conversationViews: Map<string, AgentConversationView>;
  batchId: string;
  runKeys: ReadonlyMap<string, string>;
}

/** Options for starting a preflighted and capacity-admitted Delegation Batch. */
export interface StartDelegationBatchOptions {
  params: AgentRunToolParams;
  tasks: readonly ResolvedTask[];
  cwd: string;
  signal?: AbortSignal;
  registry?: AgentRunRegistry;
  /** One model catalogue shared by the opted-in children of this invocation. */
  authorizedAuxiliaryModels?: AgentRunAuxiliaryModelSnapshot;
  onUpdate?: (progress: BatchProgressState) => void;
  onTaskResult?: (result: BatchTaskResult, batchId: string) => void;
  /**
   * Called once per started Agent Run after that run released its session resources, so owners
   * release the task's Worktree Claim while its siblings keep running. `stop()` and `onDisposed`
   * wait for the returned promise.
   */
  onTaskDisposed?: (taskId: string) => Promise<void> | void;
  /**
   * Called once after every started Agent Run released its session resources and every
   * `onTaskDisposed` settled, or when the batch never starts. `stop()` waits for the returned
   * promise, so owners release what no started run released here.
   */
  onDisposed?: () => Promise<void> | void;
}

/** Session-owned control surface for one running Delegation Batch. */
export interface DelegationBatchHandle {
  readonly batchId: string;
  readonly runKeys: ReadonlyMap<string, string>;
  readonly result: Promise<DelegationBatchOutcome>;
  /** Return finalized results only, in input order, with current views and usage. */
  snapshot(): DelegationBatchOutcome;
  /** Return progress for every task in input order. */
  progress(): BatchProgressState;
  /** Stop all active child runs and wait for their bounded disposal and `onDisposed`. */
  stop(): Promise<void>;
}
