import type { clampThinkingLevel, Model } from "@earendil-works/pi-ai";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import {
  type AgentRunAuxiliaryModelSnapshot,
  type AgentRunContext,
  type AgentRunContinuation,
  type AgentRunDisplayMetadata,
  type AgentRunDisplayResult,
  type AgentRunOutcome,
  type AgentRunProgress,
  type AgentRunProviderAuthority,
  type AgentRunRegistry,
  type AgentRunRetrospective,
  type AgentRunSessionView,
  resolveAgentRunAgentDir,
  type StartAgentRunOptions,
  startAgentRun,
  startRegisteredAgentRun,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { InspectionConfig } from "@mrclrchtr/supi-code-intelligence/headless";
import type { ChildWebToolProvision } from "@mrclrchtr/supi-core/session";
import type { ChildRunOutcome, ReviewProgress } from "../../types.ts";
import { createIsolatedChildResources } from "./child-resources.ts";
import type { ReviewRecoveryTerminalState } from "./child-tools.ts";

/** Configuration for one review adapter over the neutral Agent Run runtime. */
export interface IsolatedRunConfig<T> {
  cwd: string;
  providerAuthority?: AgentRunProviderAuthority;
  /** Optional native Pi context restored before the Reviewer Session starts. */
  context?: AgentRunContext;
  /** Retain the final native context for a checkpoint consumer. */
  captureContext?: boolean;
  protocolPrompt: string;
  roundPrompt?: string;
  // biome-ignore lint/suspicious/noExplicitAny: Model<any> is Pi's canonical type
  model: Model<any>;
  thinkingLevel: ReturnType<typeof clampThinkingLevel>;
  /** Only second opinions have a deadline and a submission reminder. */
  timeoutMs?: number;
  /** Pilot-only delivery timing, relative to the hard deadline's start. */
  onReminderDelivered?: (elapsedMs: number) => void;
  prompt: string;
  signal?: AbortSignal;
  tools: string[];
  initialActiveTools?: string[];
  customTools: ToolDefinition[];
  holder: { value?: T };
  /** Optional package-owned terminal state kept outside the neutral runtime. */
  declineHolder?: ReviewRecoveryTerminalState;
  continuation?: AgentRunContinuation;
  /** Caller-owned opt-in Agent Run Retrospective policy. */
  retrospective?: AgentRunRetrospective;
  // biome-ignore lint/suspicious/noExplicitAny: Model<any> is Pi's canonical type
  authorizedContinuationModels?: readonly Model<any>[];
  authorizedAuxiliaryModels?: AgentRunAuxiliaryModelSnapshot;
  headlessInspection?: boolean;
  /** Instruction files embedded in `prompt`; headless Orientation does not repeat them. */
  knownInstructionPaths?: readonly string[];
  codemode?: boolean;
  /** Session-provided Web tools for Reviewer Web Access. */
  webTools?: ChildWebToolProvision;
  projectTrusted?: boolean;
  /** Caller-authorized instructions and exclusions, independent of workspace trust. */
  inspectionConfig?: InspectionConfig;
  onSessionCreated?: (session: AgentRunSessionView) => undefined | (() => void);
  runDisplay?: AgentRunDisplayMetadata & { readonly runKey: string; readonly batchId: string };
  registry?: AgentRunRegistry;
  displayResult?: (outcome: ChildRunOutcome<T>) => AgentRunDisplayResult;
  onProgress?: (progress: ReviewProgress) => void;
}

function authorizedAuxiliaryModelInputs(config: {
  codemode?: boolean;
  authorizedAuxiliaryModels?: AgentRunAuxiliaryModelSnapshot;
}): { authorizedAuxiliaryModels?: AgentRunAuxiliaryModelSnapshot } {
  if (!config.codemode || !config.authorizedAuxiliaryModels) return {};
  return { authorizedAuxiliaryModels: config.authorizedAuxiliaryModels };
}

/** Convert the runtime's complete Usage snapshot to review's compact progress shape. */
function toReviewProgress(progress: AgentRunProgress): ReviewProgress {
  const usage = progress.usage;
  return {
    turns: progress.turns,
    toolUses: progress.toolUses,
    toolErrors: progress.toolErrors,
    ...(usage
      ? {
          tokens: {
            input: usage.input,
            output: usage.output,
            ...(usage.reasoning === undefined ? {} : { reasoning: usage.reasoning }),
            total: usage.totalTokens,
            cacheRead: usage.cacheRead,
            cacheWrite: usage.cacheWrite,
          },
        }
      : {}),
  };
}

function contextInput(context: AgentRunContext | undefined): { context?: AgentRunContext } {
  return context ? { context } : {};
}

function captureContextInput(captureContext: boolean | undefined): { captureContext?: boolean } {
  return captureContext ? { captureContext: true } : {};
}

function outcomeContext<T>(outcome: AgentRunOutcome<T>): { context?: AgentRunContext } {
  return outcome.context ? { context: outcome.context } : {};
}

/** Map neutral Agent Run failures back to review's stable ChildRunOutcome vocabulary. */
function mapOutcome<T>(outcome: AgentRunOutcome<T>): ChildRunOutcome<T> {
  if (outcome.kind === "success") return outcome;
  if (outcome.kind === "canceled" || outcome.kind === "timeout") return outcome;
  if (outcome.failureCode === "session-creation-failed") return outcome;
  if (outcome.failureCode === "missing-completion") {
    return { ...outcome, failureCode: "missing-structured-output" };
  }
  if (outcome.failureCode === "session-not-ready") {
    return {
      kind: "failed",
      failureCode: "session-creation-failed",
      ...(outcome.usage ? { usage: outcome.usage } : {}),
      toolUsage: outcome.toolUsage,
      ...outcomeContext(outcome),
    };
  }
  return { ...outcome, failureCode: outcome.failureCode };
}

/** Decide after the tools settle: even a terminating submission cannot suppress queued steering. */
function secondOpinionReminder<T>(
  config: IsolatedRunConfig<T>,
): StartAgentRunOptions<T>["turnEndSteering"] {
  const { timeoutMs } = config;
  if (timeoutMs === undefined) return;
  let attempted = false;
  return (elapsedMs) => {
    if (attempted || elapsedMs < timeoutMs * 0.8) return;
    attempted = true;
    if (config.signal?.aborted || config.holder.value !== undefined || config.declineHolder?.choice)
      return;
    return "You have reached 80% of your review time budget. Stop exploring and submit your review now using the evidence already collected. Report any remaining coverage gaps explicitly. Do not start new investigations.";
  };
}

/** Run one review child through the shared Agent Run lifecycle. */
export async function runIsolatedChild<T>(
  config: IsolatedRunConfig<T>,
): Promise<ChildRunOutcome<T>> {
  if (!config.providerAuthority) {
    return { kind: "failed", failureCode: "session-creation-failed" };
  }
  const agentDir = resolveAgentRunAgentDir();
  const { resourceLoader, settingsManager } = createIsolatedChildResources(
    config.cwd,
    config.protocolPrompt,
    agentDir,
    {
      traceIdentity: config.runDisplay,
      terminal: config.declineHolder,
      roundPrompt: config.roundPrompt,
      headlessInspection: config.headlessInspection,
      ...(config.knownInstructionPaths
        ? { knownInstructionPaths: config.knownInstructionPaths }
        : {}),
      ...(config.codemode ? { codemode: true } : {}),
      webTools: config.webTools,
      projectTrusted: config.projectTrusted,
      inspectionConfig: config.inspectionConfig,
    },
  );
  const runOptions: StartAgentRunOptions<T> = {
    inputs: {
      cwd: config.cwd,
      model: config.model,
      providerAuthority: config.providerAuthority,
      ...contextInput(config.context),
      thinkingLevel: config.thinkingLevel,
      tools: [...config.tools],
      ...(config.initialActiveTools ? { initialActiveTools: [...config.initialActiveTools] } : {}),
      customTools: [...config.customTools],
      ...(config.authorizedContinuationModels
        ? { authorizedContinuationModels: [...config.authorizedContinuationModels] }
        : {}),
      ...authorizedAuxiliaryModelInputs(config),
      resourceLoader,
      settingsManager,
      agentDir,
    },
    prompt: config.prompt,
    timeoutMs: config.timeoutMs,
    turnEndSteering: secondOpinionReminder(config),
    onTurnSteeringDelivered: config.onReminderDelivered,
    signal: config.signal,
    completionResolver: (_session) =>
      config.declineHolder?.choice === "declined" || config.declineHolder?.choice === "conflict"
        ? undefined
        : config.holder.value,
    ...(config.continuation ? { continuation: config.continuation } : {}),
    observer: config.onSessionCreated,
    ...(config.retrospective ? { retrospective: config.retrospective } : {}),
    ...captureContextInput(config.captureContext),
  };
  const registeredRun = config.runDisplay
    ? startRegisteredAgentRun<T>({
        ...runOptions,
        registry: config.registry,
        appendUsage: config.registry?.usageRecorder?.(config.runDisplay.taskId),
        registration: { metadata: config.runDisplay },
        transcriptSystemPrompt: config.protocolPrompt,
      })
    : undefined;
  const run = registeredRun ?? startAgentRun<T>(runOptions);
  const unsubscribe = config.onProgress
    ? run.subscribe((progress) => {
        if (
          progress.status !== "running" ||
          (progress.turns === 0 && progress.toolUses === 0 && !progress.usage)
        ) {
          return;
        }
        config.onProgress?.(toReviewProgress(progress));
      })
    : undefined;
  try {
    const outcome = mapOutcome(await run.taskResult);
    if (registeredRun) {
      config.registry?.setDisplayResult(
        registeredRun.runKey,
        config.displayResult?.(outcome) ??
          (outcome.kind === "failed" ? { failureCode: outcome.failureCode } : {}),
      );
    }
    return outcome;
  } finally {
    unsubscribe?.();
  }
}
