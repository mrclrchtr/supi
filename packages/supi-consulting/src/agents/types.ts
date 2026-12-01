import type { ConsultationExecutionFacts, ConsultingAgentId, ConsultingModel } from "../types.ts";

/** Immutable availability returned by one Consulting Agent adapter. */
export interface ConsultingAgentAvailability {
  status: "available";
  agent: ConsultingAgentId;
  agentVersion: string;
  catalogue: readonly ConsultingModel[];
  /** How to choose among the catalogue models; the tool schema shows it to the calling agent. */
  modelGuidance?: string;
}

/** A bounded reason why a Consulting Agent is not available. */
export interface ConsultingAgentUnavailable {
  status: "unavailable";
  reason: string;
  warning: string;
  agentVersion?: string;
}

/** Result of one session-scoped agent discovery. */
export type ConsultingAvailability = ConsultingAgentAvailability | ConsultingAgentUnavailable;

/** Inputs to one bounded Consultation executed by an agent adapter. */
export interface ConsultingAgentExecutionOptions {
  prompt: string;
  model: ConsultingModel;
  canonicalWorkingDirectory: string;
  workspaceAccess: boolean;
  /** Canonical extra directory roots; the agent can read and write them. */
  additionalDirectories?: readonly string[];
  continuation?: string;
  signal?: AbortSignal;
  onProgress?: (activity: string) => void;
  onWarning?: (warning: string) => void;
  onProcessStart?: () => void;
}

/** Private execution and discovery interface for the supported Consulting Agent. */
export interface ConsultingAgentAdapter {
  readonly identity: ConsultingAgentId;
  /** The agent's stable, package-managed empty Consultation Workspace. */
  readonly consultationWorkspace: string;
  discover(options?: { signal?: AbortSignal }): Promise<ConsultingAvailability>;
  /** Reject with a ConsultingAgentError and safe facts; raw diagnostics and causes stay inside the adapter. */
  execute(options: ConsultingAgentExecutionOptions): Promise<ConsultationExecutionFacts>;
}
