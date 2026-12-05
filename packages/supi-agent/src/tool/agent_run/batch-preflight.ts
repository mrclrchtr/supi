import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AgentRunContext, AgentSessionInputs } from "@mrclrchtr/supi-agent-runtime/api";
import type { ChildWebToolProvision } from "@mrclrchtr/supi-core/session";
import { isReadOnlyCapabilitySet } from "../../capabilities.ts";
import type { DelegationCheckpoint } from "../../delegation/checkpoints.ts";
import {
  type ConversationTargetResult,
  createConversationTargetResolver,
} from "../../delegation/conversation-state.ts";
import { buildModelContext, resolveAgentProfile } from "../../model-policy.ts";
import { resolveProfileDefinition } from "../../profile-catalogue.ts";
import { resolveAgentDirectory } from "../../resources.ts";
import type { AgentModelContext, AgentProfile, ProfileCatalogue } from "../../types.ts";
import type { CreatedWorktreeSummary } from "./batch-types.ts";
import type { AgentRunTaskInput, AgentRunToolParams } from "./schema.ts";
import { resolveTaskCwd } from "./task-cwd.ts";

interface PreflightError {
  taskId?: string;
  profileId: string;
  message: string;
}

interface CurrentProfileOptions {
  readonly catalogue: ProfileCatalogue;
  readonly ctx: ExtensionContext;
  readonly modelContext: AgentModelContext;
  readonly agentDir: string;
  readonly webTools?: ChildWebToolProvision;
  /** Task cwd; defaults to the parent's cwd. */
  readonly cwd?: string;
}

/** One Delegation Task after profile, model, resource, and capability preflight. */
export interface ResolvedTask {
  taskId: string;
  profileId: string;
  profile: AgentProfile;
  /** Whether the profile's capability set is read-only; writers take Worktree Claims. */
  readOnly: boolean;
  /** Runs in the Shared Worktree: the parent's cwd, without a Worktree Claim. */
  sharedWorktree?: true;
  instructions: string;
  conversationId: string;
  conversationLabel: string;
  parentCheckpointId: string | null;
  baseContext?: AgentRunContext;
  previousRunStatus?: DelegationCheckpoint["runStatus"];
  previousFailureCode?: string;
  /** Requested task cwd stored with checkpoints; undefined means the parent's cwd. */
  requestedCwd?: string;
  /** The Agent Workspace `agent_run` created for this task (`new.worktree`). */
  createdWorktree?: CreatedWorktreeSummary;
  timeoutMs?: number;
  model: AgentSessionInputs["model"];
  inputs: AgentSessionInputs;
}

/**
 * A writer reports its working directory so the parent knows which checkout holds its changes,
 * and, for a worktree `agent_run` created, its branch and base.
 */
export function writerDirectory(task: ResolvedTask): {
  workingDirectory?: string;
  sharedWorktree?: true;
  createdWorktree?: CreatedWorktreeSummary;
} {
  if (task.readOnly) return {};
  return {
    workingDirectory: task.inputs.cwd,
    ...(task.sharedWorktree ? { sharedWorktree: true as const } : {}),
    ...(task.createdWorktree ? { createdWorktree: task.createdWorktree } : {}),
  };
}

/**
 * Validate one Delegation Batch atomically before any Agent Run starts. `webTools` is the
 * invocation's snapshot of session-provided Web tools, shared by every task in the batch.
 */
export function preflightDelegationBatch(
  params: AgentRunToolParams,
  catalogue: ProfileCatalogue,
  ctx: ExtensionContext,
  webTools?: ChildWebToolProvision,
): { tasks: ResolvedTask[] } | { errors: PreflightError[] } {
  const errors = duplicateTaskErrors(params);
  const resolveTarget = createConversationTargetResolver(ctx.sessionManager.getBranch());
  const profileOptions: CurrentProfileOptions = {
    catalogue,
    ctx,
    modelContext: buildModelContext(ctx),
    agentDir: resolveAgentDirectory(),
    ...(webTools ? { webTools } : {}),
  };
  const resolved: ResolvedTask[] = [];
  const targets = new Set<string>();

  for (const task of params.tasks) {
    const result = resolvePreflightTask(task, resolveTarget(task), targets, profileOptions);
    if ("message" in result) errors.push(result);
    else resolved.push(result);
  }
  return errors.length > 0 ? { errors } : { tasks: resolved };
}

/**
 * Whether the profile's current policy is read-only, or undefined when it does not resolve. A
 * read-only conversation works the same in the Shared Worktree, so `agent_list` omits the mode.
 */
export function currentProfileReadOnly(
  profileId: string,
  catalogue: ProfileCatalogue,
): boolean | undefined {
  const entry = catalogue.profiles.find((profile) => profile.id === profileId);
  if (!entry) return undefined;
  const profile = resolveProfileDefinition(entry, catalogue.sourceDirectories);
  return "code" in profile ? undefined : isReadOnlyCapabilitySet(profile.manifest.tools);
}

/** Resolve current profile policy for a continuation or an agent_list availability row. */
export function currentProfileUnavailableReason(
  profileId: string,
  catalogue: ProfileCatalogue,
  ctx: ExtensionContext,
): string | undefined {
  const result = resolveCurrentProfile(profileId, {
    catalogue,
    ctx,
    modelContext: buildModelContext(ctx),
    agentDir: resolveAgentDirectory(),
  });
  return "error" in result ? result.error : undefined;
}

function resolvePreflightTask(
  task: AgentRunTaskInput,
  target: ConversationTargetResult,
  targets: Set<string>,
  profileOptions: CurrentProfileOptions,
): ResolvedTask | PreflightError {
  if ("error" in target) {
    return { taskId: task.id, profileId: target.profileId, message: target.error };
  }
  if (targets.has(target.conversationId)) {
    return {
      taskId: task.id,
      profileId: target.profileId,
      message: `Duplicate conversation target "${target.conversationId}".`,
    };
  }
  targets.add(target.conversationId);
  if (
    "new" in task &&
    task.new.sharedWorktree &&
    (task.new.cwd !== undefined || task.new.worktree)
  ) {
    return {
      taskId: task.id,
      profileId: target.profileId,
      message: "new.sharedWorktree excludes new.cwd and new.worktree; set only one.",
    };
  }

  const taskCwd = resolveTaskCwd(profileOptions.ctx.cwd, target.cwd);
  if ("error" in taskCwd) {
    return { taskId: task.id, profileId: target.profileId, message: taskCwd.error };
  }
  const policy = resolveCurrentProfile(target.profileId, { ...profileOptions, cwd: taskCwd.cwd });
  if ("error" in policy) {
    return { taskId: task.id, profileId: target.profileId, message: policy.error };
  }
  const inputs: AgentSessionInputs = {
    ...policy.effective.inputs,
    ...(target.context ? { context: target.context } : {}),
  };
  return {
    taskId: task.id,
    profileId: target.profileId,
    profile: policy.profile,
    readOnly: isReadOnlyCapabilitySet(policy.profile.manifest.tools),
    instructions: task.instructions,
    conversationId: target.conversationId,
    conversationLabel: target.label,
    parentCheckpointId: target.parentCheckpointId,
    ...(target.context ? { baseContext: target.context } : {}),
    ...(target.previousRunStatus ? { previousRunStatus: target.previousRunStatus } : {}),
    ...(target.previousFailureCode ? { previousFailureCode: target.previousFailureCode } : {}),
    ...(target.cwd === undefined ? {} : { requestedCwd: target.cwd }),
    ...(target.sharedWorktree ? { sharedWorktree: true as const } : {}),
    timeoutMs: policy.effective.timeoutMs,
    model: policy.effective.model,
    inputs,
  };
}

function resolveCurrentProfile(
  profileId: string,
  options: CurrentProfileOptions,
):
  | {
      profile: AgentProfile;
      effective: Exclude<ReturnType<typeof resolveAgentProfile>, { code: string }>;
    }
  | { error: string } {
  const profileEntry = options.catalogue.profileIds.includes(profileId)
    ? options.catalogue.profiles.find((profile) => profile.id === profileId)
    : undefined;
  if (!profileEntry) {
    return { error: `Agent Profile "${profileId}" is unknown or unavailable.` };
  }
  const profile = resolveProfileDefinition(profileEntry, options.catalogue.sourceDirectories);
  if ("code" in profile) return { error: profile.message };
  const effective = resolveAgentProfile(profile, options.modelContext, {
    cwd: options.cwd ?? options.ctx.cwd,
    agentDir: options.agentDir,
    projectTrusted: options.ctx.isProjectTrusted(),
    providerAuthority: options.modelContext.providerAuthority,
    ...(options.webTools ? { webTools: options.webTools } : {}),
  });
  if ("code" in effective) return { error: effective.message };
  return { profile, effective };
}

/**
 * The conservative writer rule of the claim-free `runDelegationBatch()` interface: a batch with a
 * mutation-capable profile must be a single task. `agent_run` admits writers through Worktree Claims.
 */
export function singleWriterBatchError(
  tasks: readonly ResolvedTask[],
  taskCount: number,
): PreflightError | undefined {
  const hasMutationProfile = tasks.some((task) => !task.readOnly);
  if (!hasMutationProfile || taskCount <= 1) return undefined;
  return {
    profileId: "(batch)",
    message:
      "Mutation-capable profiles require a single-task batch. Reduce to one task or use only read-only profiles.",
  };
}

function duplicateTaskErrors(params: AgentRunToolParams): PreflightError[] {
  const errors: PreflightError[] = [];
  const ids = new Set<string>();
  for (const task of params.tasks) {
    if (ids.has(task.id)) {
      errors.push({
        taskId: task.id,
        profileId: taskProfile(task),
        message: `Duplicate task ID "${task.id}".`,
      });
    }
    ids.add(task.id);
  }
  return errors;
}

function taskProfile(task: AgentRunTaskInput): string {
  return "new" in task ? task.new.profile : "(continue)";
}
