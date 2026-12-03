// Tools of `model-only` exposure for the stubs in model-only-tools.ts: declared to the model,
// never callable from a codemode script. Names and descriptions are copies of SuPi's tools as of
// 2026-12-03 (commit ab1e58f1), frozen like the variants, so a later change of the packages does
// not change what earlier runs measured.

/** Names in the order the stubs declare them, which is the order the rule names them in. */
export const MODEL_ONLY_TOOLS = [
  "agent_run",
  "agent_result",
  "agent_cancel",
  "agent_list",
  "review_run",
  "ask_user",
];

/** Tool descriptions without the per-tool sentence. */
export const MODEL_ONLY_DESCRIPTIONS = {
  agent_run:
    "Delegate work with new: { profile, cwd? }, or continue a saved conversation with continue: { conversationId } from agent_run or agent_list. New conversations do not inherit parent history. Each run adds only its new instructions and sharedContext. Collect completed background results with agent_result before continuing. A mutation-capable task must be the only task of a foreground batch unless it has its own linked worktree: new.cwd outside the parent's and the main worktree, or new.worktree: { base?, branch? }, which creates one on a new branch and keeps it after the run. With its own worktree it can run in the background and beside other tasks; each writer needs a different worktree. Worktrees are not sandboxes: they share Git refs, stash, config, hooks, ports, and temporary directories.",
  agent_result:
    "Collect background agent_run and review_run results, their not yet reported token usage, and saved conversation checkpoints. Collect a completed run before continuing its conversation. Reads are repeatable; use completion notices or an explicit wait instead of polling.",
  agent_cancel:
    "Request a stop for one background agent_run or review_run batch. Repeated requests are harmless; use agent_result for any pending or uncollected task results and token usage.",
  agent_list:
    "List saved agent conversations on the active parent branch. Use the conversationId with agent_run continue. Results are bounded and paged; this tool does not return child history.",
  review_run:
    "Run independent inspection-only code reviews or repository-state audits against defined criteria in one frozen snapshot. Return structured findings, criteria coverage, and per-task verdicts. In TUI and RPC it runs in the background by default and returns a handle once the snapshot is frozen; after the completion notice, collect the report with agent_result instead of polling. Not for general repository exploration or implementation.",
  ask_user:
    "Open a blocking interactive TUI form only when a focused user decision blocks progress after available inspection. Not for status updates or broad surveys. Supports 1-10 choice/text questions, one active form, and sequential execution; requires TUI custom UI.",
};

/** The sentence each description carried before commit ab1e58f1 (variant `per-tool`). */
export function perToolSentence(name) {
  return `${name} is unavailable inside codemode; call it only directly.`;
}

/**
 * The rule `supi-pi-patches` appends to the `codemode` rules for these tools, as
 * `codemodeDirectToolsRule()` renders it at commit ab1e58f1 (variant `rule`).
 */
export const MODEL_ONLY_RULE =
  "`agent_run`, `agent_result`, `agent_cancel`, `agent_list`, `review_run` and `ask_user` are not callable from codemode scripts; call them directly.";

/**
 * Pi's error when a script calls a tool it cannot reach, as of Pi 1.7.0:
 * "TypeError: tools.ask_user does not exist. ALL_TOOLS lists every tool; …". Older Pi versions
 * threw "tools.ask_user is not a function"; both count. Group 1 is the tool name.
 */
export const MISSING_TOOL_ERROR = /\btools\.(\w+) (?:does not exist|is not a function)/g;

/** A script source that names a model-only tool as a member of `tools`. */
export const MODEL_ONLY_SCRIPT_CALL = new RegExp(
  String.raw`\btools\s*(?:\.\s*|\[\s*["'\x60])(?:${MODEL_ONLY_TOOLS.join("|")})\b`,
);
