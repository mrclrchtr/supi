export const toolDescription =
  "Run independent inspection-only code reviews or repository-state audits against defined criteria in one frozen snapshot. Return structured findings, criteria coverage, full verdicts or partial verification outcomes, and conversation references for completed tasks. In TUI and RPC it runs in the background by default; after the completion notice, collect the report with agent_result instead of polling. Use continue for full reassessment, verify for partial fix checks on the same change assignment, or a fresh review for independent judgment. Both saved selectors keep the original base. Not for general repository exploration or implementation.";

export const promptSnippet = "Run independent inspection-only reviews or follow-ups";

export const promptGuidelines: string[] = [];
