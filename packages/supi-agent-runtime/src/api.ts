/** Public API for @mrclrchtr/supi-agent-runtime. */

export type {
  AgentRunAuxiliaryModelSnapshot,
  AgentRunStartupRace,
} from "./auxiliary-models.ts";
export { captureAgentRunAuxiliaryModels, raceAgentRunStartup } from "./auxiliary-models.ts";
export { readResultCollection } from "./background/collection.ts";
export { registerRunBatchOwner } from "./background/register.ts";
export type {
  CompletionNotice,
  CompletionNoticeGranularity,
  CompletionNoticeTarget,
  RunBatch,
  RunBatchCollection,
  RunBatchHandle,
  RunBatchMode,
  RunBatchOwner,
  RunBatchOwnerOptions,
  RunBatchResultRenderer,
  RunBatchStartControl,
  RunBatchTask,
  RunBatchTaskOf,
  RunBatchUsageReceipt,
  StartRunBatchOptions,
} from "./background/types.ts";
export type { AgentRunContextDelta } from "./context.ts";
export { cloneAgentRunContext, contextDelta, extendContext } from "./context.ts";
export type {
  Activity,
  ChainDamage,
  DeliveryDecision,
  RunCheckpointRecord,
  RunConversationFormat,
  RunConversations,
  RunConversationTask,
  SavedRunConversation,
} from "./conversation-types.ts";
export { RunConversationConflict } from "./conversation-types.ts";
export { createDebugAgentRunRetrospective } from "./debug-retrospective.ts";
export type { AgentRunDiagnosticErrorRow } from "./diagnostics.ts";
export {
  createEarlyCancellationDiagnostics,
  createUnobservedAgentRunDiagnostics,
  formatAgentRunDiagnostics,
  getAgentRunDiagnosticErrorRows,
} from "./diagnostics.ts";
export type {
  AgentRunInstructionFile,
  AmbientAgentResourceOptions,
  IsolatedAgentResourceOptions,
  IsolatedAgentResources,
} from "./isolated-resources.ts";
export {
  createAmbientAgentResources,
  createIsolatedAgentResources,
  resolveAgentRunAgentDir,
} from "./isolated-resources.ts";
export type { AgentRunProviderAuthority, AgentRunRequestAuth } from "./provider-authority.ts";
export { createAgentRunProviderAuthority } from "./provider-authority.ts";
export { startAgentRun, startRegisteredAgentRun } from "./run.ts";
export { readRunCheckpoints } from "./run-checkpoints.ts";
export { createRunConversations } from "./run-conversations.ts";
export { AgentRunRegistry } from "./session/agent-run-registry.ts";
export type {
  AgentRunDisplayConversation,
  AgentRunDisplayDetails,
  AgentRunDisplayEntry,
  AgentRunDisplayMetadata,
  AgentRunDisplayResult,
  AgentRunRegistration,
  AgentRunRegistryRun,
  AgentRunRegistrySnapshot,
  AgentRunStopResult,
} from "./session/agent-run-registry-types.ts";
export type {
  AgentRunTranscriptDocument,
  AgentRunTranscriptMetadata,
  AgentRunTranscriptOperation,
  AgentRunTranscriptSource,
  AgentRunTranscriptStatus,
  AgentRunTranscriptStatusSnapshot,
} from "./session/transcript-store.ts";
export { AgentRunTranscriptCapture, AgentRunTranscriptStore } from "./session/transcript-store.ts";
export { type ReviewOutput, reviewRunOutputSchema } from "./tool/agent_result/review-schema.ts";
export type {
  AgentRunContext,
  AgentRunContinuation,
  AgentRunContinuationContext,
  AgentRunContinuationEvent,
  AgentRunContinuationFailureCode,
  AgentRunContinuationStep,
  AgentRunContinuationTurn,
  AgentRunDiagnostics,
  AgentRunFailureCode,
  AgentRunHandle,
  AgentRunLifecycleTrace,
  AgentRunLifecycleTraceEntry,
  AgentRunMessage,
  AgentRunObserver,
  AgentRunOutcome,
  AgentRunProgress,
  AgentRunProgressListener,
  AgentRunRetrospective,
  AgentRunRetrospectiveFailureReason,
  AgentRunRetrospectiveResult,
  AgentRunSessionView,
  AgentRunStatus,
  AgentRunSteerResult,
  AgentRunTaskMetrics,
  AgentRunToolRenderer,
  AgentSessionInputs,
  CompletionResolver,
  RegisteredAgentRunHandle,
  SafeAssistantStopReason,
  SessionReadinessCheck,
  StartAgentRunOptions,
  StartRegisteredAgentRunOptions,
} from "./types.ts";
export { registerAgentCleanupCommand } from "./ui/agent-cleanup-command.ts";
export type { RegisterAgentsCommandOptions } from "./ui/agents-command.ts";
export {
  clearAgentsProfilePages,
  getAgentRunRegistry,
  openAgentsViewer,
  registerAgentsCommand,
} from "./ui/agents-command.ts";
export type {
  AgentsProfileDiagnostic,
  AgentsProfilePageEntry,
  AgentsProfilePages,
  AgentsProfilePagesData,
} from "./ui/agents-overlay-data.ts";
export type { CancellableLoaderOptions } from "./ui/run-loader.ts";
export { withCancellableLoader } from "./ui/run-loader.ts";
export type { LoaderTranscriptSource } from "./ui/run-loader-transcript.ts";
export { combineAgentRunUsage, remainingTaskUsage } from "./usage.ts";
