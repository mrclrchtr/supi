import type { additionalSlotSnapshot } from "./additional.ts";

export const toolDescription =
  "Run independent inspection-only code reviews or repository-state audits against defined criteria in one frozen snapshot. Return structured findings, criteria coverage, full verdicts or partial verification outcomes, and conversation references for completed tasks. In TUI and RPC it runs in the background by default; after the completion notice, collect the report with agent_result instead of polling. After a stop, collect with wait: true without waiting for a notice. Use continue for full reassessment, verify for partial fix checks on the same change assignment, or a fresh review for independent judgment. Only batch verification after a full review can check a single clean replay plus bounded fixes on an advanced base. After a timeout, temporary outage or exhausted guarded recovery, use resume alone with the returned resumeId to finish the same inspection, including second opinions. Resume canceled tasks only on explicit request. Not for general repository exploration or implementation.";

/** Registration snapshot only. Each launch rechecks trust, configuration and model access. */
export function reviewDescription(snapshot: ReturnType<typeof additionalSlotSnapshot>) {
  const slots = snapshot.map(
    (entry) =>
      `${entry.slot}: ${entry.model} (${entry.available ? "available" : "unavailable"} locally${"invalid" in entry ? ": invalid settings" : ""})`,
  );
  if (!slots.length) return toolDescription;
  return `${toolDescription} Review Pilot slots (provider health not checked): ${slots.join(", ")}. For each fresh background change review with full committed from/to hashes and pilot on, include all locally available authorized slots in secondOpinions.slots unless explicitly directed otherwise. SuPi supplies the second-opinion brief. Put change-specific requirements and risks in secondOpinions.instructions, with optional sources, no profile or other reviewers' conclusions. Respect trust and provider permissions: private evidence and charges are possible without another prompt. Use selectedSlots: [] to skip, additionalReviewer for explicit standalone requests or a linked retry with primaryExecutionId when no resume is available. Collect each batch separately; never wait for extras to act on the primary.`;
}

export const promptSnippet = "Run independent inspection-only reviews or follow-ups";

export const promptGuidelines: string[] = [];
