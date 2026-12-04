import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CHILD_WEB_TOOL_NAMES } from "@mrclrchtr/supi-core/session";
import type { AgentCapabilityId, AgentProfile } from "../types.ts";
import { PLAN_CRITIC_SYSTEM_PROMPT } from "./prompt.ts";
import type { PlanCritiqueSettings } from "./settings.ts";

/** Stable identity of the Plan Critic's internal profile value; never a Profile ID in the catalogue. */
export const PLAN_CRITIC_PROFILE_ID = "plan-critic";

/** Tools every Plan Critic receives; `bash` stays unrestricted and mutation-capable. */
const BASE_TOOLS: readonly AgentCapabilityId[] = [
  "read",
  "grep",
  "find",
  "ls",
  "bash",
  "code_resolve",
  "code_inspect",
  "code_orientation",
  "code_graph",
  "code_find",
  "code_health",
];

/**
 * Code-defined policy of the Plan Critic for one Plan Critique. It is not an Agent Profile: it
 * has no Profile Directory, is never in the Profile Catalogue, has no profile settings, and
 * `agent_run` cannot select it. It only reuses `createAgentSessionInputs()` and the model policy.
 *
 * The settings select codemode and an explicit model or thinking level; everything else is fixed.
 * It loads no instruction files: `AGENTS.md` and `CLAUDE.md` address the Plan Author and would
 * steer the Plan Critic from outside its fixed prompt.
 */
export function planCriticPolicy(settings: PlanCritiqueSettings): AgentProfile {
  return Object.freeze({
    id: PLAN_CRITIC_PROFILE_ID,
    source: "package",
    // Descriptive only; resource compilation never reads a custom prompt from this path.
    directory: resolve(dirname(fileURLToPath(import.meta.url)), PLAN_CRITIC_PROFILE_ID),
    manifest: Object.freeze({
      description: "Independent check of the last agent answer",
      tools: Object.freeze([
        ...BASE_TOOLS,
        ...(settings.codemode ? (["codemode"] as const) : []),
        // Conditional Capabilities: a run receives the Web tools the containing session provides.
        ...CHILD_WEB_TOOL_NAMES,
      ]),
      systemPrompt: "custom",
      instructionScopes: Object.freeze([]),
      // Explicit values go through the same model policy as Agent Profiles (ADR 0005).
      ...(settings.model ? { model: settings.model } : {}),
      ...(settings.thinking ? { thinking: settings.thinking } : {}),
    }),
    customSystemPrompt: PLAN_CRITIC_SYSTEM_PROMPT,
  }) as AgentProfile;
}
