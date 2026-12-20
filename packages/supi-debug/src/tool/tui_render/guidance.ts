// Prompt guidance and tool description for the tui_render tool.

export const toolDescription =
  "Render a stored tool call from the current branch with Pi's real TUI renderers and theme. Shows the final result by default, or simulates a running call before output. Never reruns the tool. Use after /reload to check renderer changes.";

export const promptSnippet = "see how a tool result renders in the TUI";

export const promptGuidelines: string[] = [
  'Use tui_render with format "marked" to check tone (success, warning, error, dim) instead of asking the user for screenshots.',
];
