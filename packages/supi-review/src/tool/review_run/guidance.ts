export const toolDescription =
  "Run independent inspection-only code reviews or repository-state audits against defined criteria in one frozen snapshot. Return structured findings, criteria coverage, per-task verdicts, and conversation references for completed tasks. In TUI and RPC it runs in the background by default; after the completion notice, collect the report with agent_result instead of polling. Continue one completed task with tasks: [{ continue: { conversationId } }] on a new target; use a fresh review for independent judgment. Not for general repository exploration or implementation.";

export const promptSnippet = "Run independent inspection-only reviews or follow-ups";

export const promptGuidelines: string[] = [];
