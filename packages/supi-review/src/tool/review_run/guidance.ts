import type { additionalSlotSnapshot } from "./additional.ts";

export const toolDescription =
  "Run independent inspection-only code reviews or repository-state audits against defined criteria in one frozen snapshot. Return structured findings, criteria coverage, full verdicts or partial verification outcomes, and conversation references for completed tasks. In TUI and RPC it runs in the background by default; after the completion notice, collect the report with agent_result instead of polling. Use continue for full reassessment, verify for partial fix checks on the same change assignment, or a fresh review for independent judgment. Both keep the original base. After a temporary outage use resume alone with the returned resumeId to finish that inspection on its original target. Not for general repository exploration or implementation.";

/** Registration snapshot only. Each launch rechecks trust, configuration and model access. */
export function reviewDescription(snapshot: ReturnType<typeof additionalSlotSnapshot>) {
  const slots = snapshot.map(
    (entry) =>
      `${entry.slot}: ${entry.model} (${entry.available ? "available" : "unavailable"} locally${"invalid" in entry ? ": invalid settings" : ""})`,
  );
  if (!slots.length) return toolDescription;
  return `${toolDescription} Review Pilot slots (provider health not checked): ${slots.join(", ")}. For every fresh committed change with the pilot on, unless explicitly instructed otherwise, record all available authorized slots in selectedSlots and launch each via additionalReviewer. Respect trust and provider permissions, including for private repositories: evidence may reach providers without a prompt. Unless explicitly requested, launch only with the pilot on and a measured primary Review ID. Pass it as primaryExecutionId in each separate background call with the same full committed from/to and independent inline instructions, never others' conclusions. Don't wait for extras to collect, assess or act on the primary.`;
}

export const promptSnippet = "Run independent inspection-only reviews or follow-ups";

export const promptGuidelines: string[] = [];
