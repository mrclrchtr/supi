/** Selection guidance for the consulting_run tool, which activates after session-start discovery. */
export const toolDescription =
  "Consult an external agent for an independent second opinion: before committing to a non-trivial plan or a hard-to-reverse design decision, after two failed attempts at one problem, before declaring a larger task done, or for multi-source web research. It is slow and costly; skip it for routine work. It does not see this conversation. Use direct tools for repository facts. Expose the current workspace only when the Consultation needs repository evidence. The agent can run commands and change files in exposed and configured directories.";

/** One-line entry in the default prompt's tool list. */
export const promptSnippet = "get an independent second opinion or research from an external agent";

/** Optional reminders for the calling agent; they reach it only through Pi's default prompt. */
export const promptGuidelines: string[] = [
  "Write a self-contained consulting_run prompt with the goal, constraints, what you tried, and the question; the agent does not see this conversation.",
];
