import {
  createIsolatedAgentResources,
  type IsolatedAgentResources,
} from "@mrclrchtr/supi-agent-runtime/api";
import {
  createHeadlessInspectionProfile,
  type InspectionConfig,
} from "@mrclrchtr/supi-code-intelligence/headless";
import type { ChildWebToolProvision } from "@mrclrchtr/supi-core/session";
import type { ReviewRecoveryTerminalState } from "./child-tools.ts";
import { registerProviderTrace, type TraceIdentity } from "./provider-trace.ts";
import { registerSubmissionGuard } from "./submission-guard.ts";

/** Optional Reviewer Extension Set settings for one isolated child. */
export interface IsolatedChildResourceOptions {
  /** Correlation keys only; the trace never records other display metadata. */
  traceIdentity?: TraceIdentity;
  /** Shared with the continuation policy, independent of Debug and audit settings. */
  terminal?: ReviewRecoveryTerminalState;
  headlessInspection?: boolean;
  /** Runtime instructions appended to the packet in this session only. */
  roundPrompt?: string;
  /** Instruction files embedded in the first prompt, seeded into headless Orientation dedup. */
  knownInstructionPaths?: readonly string[];
  /** Load Pi codemode only for an explicitly opted-in Reviewer. */
  codemode?: boolean;
  /** Session-provided Web tools for Reviewer Web Access; omitted means none. */
  webTools?: ChildWebToolProvision;
  projectTrusted?: boolean;
  /** Caller-authorized instructions and exclusions, independent of workspace trust. */
  inspectionConfig?: InspectionConfig;
}

/**
 * Build Reviewer resources through the shared isolated Agent Run builder, with the
 * package-owned protocol as the complete system prompt and no context files. Reviewers receive
 * repository instruction files in the Reviewer Packet instead.
 */
export function createIsolatedChildResources(
  cwd: string,
  protocolPrompt: string,
  agentDir: string,
  options: IsolatedChildResourceOptions = {},
): IsolatedAgentResources {
  return createIsolatedAgentResources({
    cwd,
    agentDir,
    projectTrusted: options.projectTrusted ?? false,
    systemPrompt: protocolPrompt,
    ...(options.codemode ? { codemode: true } : {}),
    ...(options.webTools
      ? { webTools: { provision: options.webTools, toolNames: options.webTools.toolNames } }
      : {}),
    extensions: [
      {
        name: "supi-review-round",
        factory(pi) {
          registerProviderTrace(pi, options.traceIdentity);
          if (options.terminal)
            registerSubmissionGuard(pi, options.terminal, options.traceIdentity);
          if (!options.roundPrompt) return;
          const round = {
            customType: "review-round",
            content: options.roundPrompt,
            display: false,
          };
          let pending = true;
          pi.on("before_agent_start", (event) => {
            // Only change Pi's model-facing cwd section, never the tools' actual cwd.
            event.systemPromptOptions.sections.cwd =
              "Frozen Review Workspace (see current review round)";
            if (!pending) return;
            pending = false;
            return { message: round };
          });
          // Compaction can summarize the packet and its instructions mid-run. Restore only
          // the contract, never historical evidence, ahead of any retained recovery prompt.
          pi.on("context", ({ messages }) => {
            const summary = messages[0];
            if (summary?.role !== "compactionSummary") return;
            if (
              messages.some(
                (message) =>
                  message.role === "custom" &&
                  message.customType === round.customType &&
                  message.content === round.content,
              )
            )
              return;
            return {
              messages: [
                summary,
                { role: "custom", ...round, timestamp: summary.timestamp },
                ...messages.slice(1),
              ],
            };
          });
        },
      },
      ...(options.headlessInspection
        ? [
            {
              name: "supi-code-intelligence-headless",
              factory: createHeadlessInspectionProfile({
                inspectionConfig: options.inspectionConfig,
                ...(options.knownInstructionPaths
                  ? { knownInstructionPaths: options.knownInstructionPaths }
                  : {}),
              }),
            },
          ]
        : []),
    ],
  });
}
