import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolveReviewConfig } from "../../config.ts";
import { resolveAgentReviewModel } from "../../model.ts";
import { secondOpinionPilotActive } from "../../pilot-rollout.ts";

export const toolDescription =
  "Run independent inspection-only code reviews or repository-state audits against defined criteria in one frozen snapshot. Return structured findings, criteria coverage, full verdicts or partial verification outcomes, and conversation references for completed tasks. In TUI and RPC it runs in the background by default; after the completion notice, collect the report with agent_result instead of polling. Use continue for full reassessment, verify for partial fix checks on the same change assignment, or a fresh review for independent judgment. Both saved selectors keep the original base. Not for general repository exploration or implementation.";

/** Session-start snapshot only. Each launch rechecks trust, configuration and model access. */
export function reviewDescription(ctx?: ExtensionContext) {
  if (!secondOpinionPilotActive || !ctx) return toolDescription;
  const { config } = resolveReviewConfig(ctx);
  if (!config.pilotEnabled || !Array.isArray(config.additionalReviewers)) return toolDescription;
  const slots = config.additionalReviewers.slice(0, 2).flatMap((entry, index) => {
    if (typeof entry?.model !== "string" || !/^\S+\/\S+$/.test(entry.model.trim())) return [];
    const model = entry.model.trim();
    const available = availableSlot(ctx, model, entry.timeoutSeconds);
    return [`${index + 1}: ${model} (${available ? "available" : "unavailable"})`];
  });
  if (!slots.length) return toolDescription;
  return `${toolDescription} Review Pilot slots at session start: ${slots.join(", ")}. For each fresh committed change choose zero, one or both available slots by risk, uncertainty and likely independent value. Respect instructions, trust and provider permissions, including for private repositories: evidence may reach providers without a prompt. Launch each separately in background with primaryExecutionId from the primary start, its full committed from/to and independent inline instructions, never others' conclusions. Don't wait for extras to collect, assess or act on the primary.`;
}

function availableSlot(ctx: ExtensionContext, model: string, seconds = 600) {
  try {
    return (
      Number.isInteger(seconds) &&
      seconds >= 1 &&
      seconds <= 3600 &&
      !!resolveAgentReviewModel(ctx, model)
    );
  } catch {
    return false;
  }
}

export const promptSnippet = "Run independent inspection-only reviews or follow-ups";

export const promptGuidelines: string[] = [];
