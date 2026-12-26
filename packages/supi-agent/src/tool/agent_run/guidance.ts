/** Selection guidance for the agent_run tool. */
export const toolDescription =
  "Delegate work with new: { profile, cwd? }, or continue a saved conversation with continue: { conversationId } from agent_run or agent_list. New conversations do not inherit parent history. Each run adds only its new instructions and sharedContext. Collect completed background results with agent_result before continuing. A mutation-capable task must be the only task of a foreground batch unless it has its own linked worktree: new.cwd outside the parent's and the main worktree, or new.worktree: { base?, branch? }, which creates one on a new branch and keeps it after the run. With its own worktree it can run in the background and beside other tasks; each writer needs a different worktree. new.sharedWorktree: true instead runs it in your current worktree beside you and other tasks, when it needs your checkout (running servers, uncommitted or ignored files) and colliding edits are acceptable. Worktrees are not sandboxes: they share Git refs, stash, config, hooks, ports, and temporary directories.";

/** Optional reminders for the calling agent; they reach it only through Pi's default prompt. */
export const promptGuidelines: string[] = [
  "When the scope is uncertain, state the limits in agent_run instructions. If the agent reports a scope expansion, continue the same conversation with a bounded task.",
  "Check the paths and facts you pass to agent_run; the child cannot ask and spends calls on a wrong path.",
  "Name in agent_run instructions only the documents the task needs; long reading lists get skipped.",
];
