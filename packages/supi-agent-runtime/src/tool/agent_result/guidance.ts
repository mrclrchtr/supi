/** Selection guidance for background result collection. */
export const toolDescription =
  "Collect background agent_run and review_run results, their not yet reported token usage, and saved conversation checkpoints. Collect a completed run before continuing its conversation. Reads are repeatable; use completion notices or an explicit wait instead of polling. agent_result is unavailable inside codemode; call it only directly.";
