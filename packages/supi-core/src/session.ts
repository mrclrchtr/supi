// supi-core session domain — session utilities and registries.

export type { AgentRunsWorkingEvent, WaitingUiEvent } from "./activity-signals.ts";
export {
  AGENT_RUNS_WORKING_EVENT,
  runWaitingUi,
  WAITING_UI_END_EVENT,
  WAITING_UI_START_EVENT,
} from "./activity-signals.ts";
export {
  AGENT_RUN_CHILD_QUERY_EVENT,
  answerAgentRunChildQueries,
  isAgentRunChild,
} from "./agent-run-child.ts";

export type {
  ChildWebToolName,
  ChildWebToolProvision,
  ChildWebToolsRequestContext,
} from "./child-web-tools.ts";
export {
  CHILD_WEB_TOOL_NAMES,
  callableChildWebToolNames,
  provideChildWebTools,
  requestChildWebTools,
} from "./child-web-tools.ts";
export { createRegistry, createSessionStateRegistry } from "./registry-utils.ts";
export type {
  SessionCapabilitySkill,
  SessionCapabilitySkillProvider,
  SessionCapabilityState,
} from "./session-capabilities.ts";
export {
  applySessionCapabilityProfile,
  captureSessionCapabilityExclusions,
  clearPendingSessionCapabilityForks,
  createEmptySessionCapabilityState,
  decodeSessionCapabilities,
  findSessionCapabilities,
  getSessionCapabilitySkillProvider,
  isSessionCapabilityProfileModified,
  readPendingSessionCapabilityFork,
  registerSessionCapabilitySkillProvider,
  SESSION_CAPABILITIES_ENTRY,
  sessionCapabilityState,
  setPendingSessionCapabilityFork,
} from "./session-capabilities.ts";
export type {
  ResolveSessionCapabilityProfilesOptions,
  SessionCapabilityProfile,
  SessionCapabilityProfileDefault,
  SessionCapabilityProfileDefinition,
  SessionCapabilityProfileDiagnostic,
  SessionCapabilityProfileEntry,
  SessionCapabilityProfileScope,
  SessionCapabilityProfileSnapshot,
  SessionCapabilityProfilesResolution,
  SessionCapabilityProfilesSection,
  SessionCapabilityProfileValidation,
} from "./session-capability-profiles.ts";
export {
  decodeSessionCapabilityProfileSnapshot,
  isSessionCapabilityProfileId,
  resolveSessionCapabilityProfiles,
  validateSessionCapabilityProfile,
} from "./session-capability-profiles.ts";
export type { SessionNameTrackerHost } from "./session-utils.ts";
export {
  createSessionNameTracker,
  getActiveBranchEntries,
} from "./session-utils.ts";
export type { SideRunEvent } from "./side-run.ts";
export { runSideRun, SIDE_RUN_END_EVENT, SIDE_RUN_START_EVENT } from "./side-run.ts";
export type { StartupWork, StartupWorkCollector } from "./startup-work.ts";
export { collectStartupWork, reportStartupWork, STARTUP_WORK_EVENT } from "./startup-work.ts";
export type {
  RecordedToolActivationCause,
  ToolActivationCause,
  ToolActivationRecord,
  ToolActivationSetting,
} from "./tool-activation.ts";
export {
  clearToolActivations,
  getToolActivation,
  setToolsActive,
} from "./tool-activation.ts";
