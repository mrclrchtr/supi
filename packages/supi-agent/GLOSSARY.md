# supi-agent

Runs user-requested delegation through managed Agent Runs while keeping profiles, workspace policy, and results explicit.

## Language

**Agent Profile**:
A named user or trusted-project policy that supplies an Agent Run's instructions, model preferences, and allowed tools.
_Avoid_: Agent type, role, preset

**Disabled Agent Profile**:
An Agent Profile that remains configured but is unavailable for selection or new Delegation Tasks.
_Avoid_: Deleted profile, hidden profile

**Profile Directory**:
A Profile Directory definition containing a partial `profile.json` settings manifest and optional Markdown prompt assets. Package, global, and trusted-project Profile Directories are separate sources rather than entries in shared SuPi configuration.
_Avoid_: Profile file, agents config entry, profile bundle

**Profile ID**:
The stable name of a Profile Directory and the identifier used by Delegation Tasks. Project, global, and package sources are resolved per field; omitted fields fall through to lower-precedence sources while lists remain whole-field values.
_Avoid_: Profile name field, agent name, source-qualified profile

**Profile Catalogue**:
The fixed collection of discovered Agent Profiles, their sources, availability, and Profile Diagnostics. Membership in the catalogue does not imply availability for Delegation Tasks.
_Avoid_: Live profile registry, discovered agents

**Profile Diagnostic**:
A bounded configuration error for one unavailable Profile Directory source or incomplete resolved Profile ID. Invalid sources are skipped as a whole, lower-precedence fields may supply the effective profile, and diagnostics appear in settings, startup warnings, and SuPi debug events without entering model-facing guidance.
_Avoid_: Profile warning, fallback notice, Agent Run failure

**Agent Capability Set**:
The fixed package-owned set of tools that Agent Profiles may select for Agent Runs. It includes Pi built-ins, explicitly supported child-capable extensions, and package-owned tools, never ambient extensions. Profiles with an Ambient Capability Policy do not select from it.
_Avoid_: Inherited tools, parent tool set, extension allowlist

**Ambient Capability Policy**:
An Agent Profile's choice to receive, instead of the Agent Capability Set, the tools, extensions, and skills that Pi's normal discovery loads for the Agent Run's working directory, as new instances in the child. It excludes everything the user triggers or answers (prompt templates, commands, themes, keybindings, Ask User) and the Delegation tools themselves. A profile with this policy is always a Mutation-Capable Profile.
_Avoid_: Parent tools, inherited session, cloned parent, full access

**Conditional Capability**:
A member of the Agent Capability Set that an Agent Profile may allow but an Agent Run receives only when the containing session currently provides it. An unavailable Conditional Capability is absent from that run rather than a startup failure.
_Avoid_: Optional tool, inherited tool, parent tool

**Agent Prompt Policy**:
An Agent Profile's choice of one complete base prompt: Pi-native, package-owned by Prompt ID, or a Custom System Prompt from the Profile Directory's `SYSTEM.md`.
_Avoid_: Prompt mode, system prompt type, layered prompt

**Custom System Prompt**:
The complete system prompt stored in a Profile Directory's `SYSTEM.md` and selected by `systemPrompt: "custom"`.
_Avoid_: Profile Prompt, Markdown body, appended instructions

**Agent Instruction Scope**:
One of the explicit `global` or `project` AGENTS.md/CLAUDE.md sources selected by an Agent Profile's required `instructionScopes` set. `project` uses Pi's normal cwd-ancestry context discovery; Pi SYSTEM.md and APPEND_SYSTEM.md files are not instruction-scope inputs.
_Avoid_: Applied context, prompt inheritance, resource mode

**Delegation Task**:
One caller-defined objective assigned to an Agent Profile and producing its own Agent Run Outcome independently of sibling tasks.
_Avoid_: Job, step, chain link

**Delegation Conversation**:
The retained child context shared by an initial Delegation Task and its later Delegation Follow-Ups, each with a separate Agent Run. Separate conversations can use the same Agent Profile, and each belongs to one containing session and remains available when that session is reopened.
_Avoid_: Agent Profile, persistent worker, shared agent memory

**Delegation Follow-Up**:
Additional caller instructions that start a new Agent Run from a Delegation Conversation's saved checkpoint, including after failure or cancellation. It uses the current policy for the same Profile ID and does not automatically repeat interrupted actions.
_Avoid_: Retry, interrupted-run recovery, active-run steering

**Delegation Checkpoint**:
The child conversation state associated with a stored Delegation Task Result. It identifies the context available to a later follow-up on the active parent branch.
_Avoid_: Conversation View, human transcript, memory summary

**Delegation Batch**:
A Run Batch of independent Delegation Tasks, accepted only when every selected profile and policy resolves successfully. Every task in a valid multi-task batch, whose writers all hold leases, starts concurrently without a queue; canceling the batch cancels every active Agent Run in it.
_Avoid_: Workflow, chain, DAG

**Background Delegation Batch**:
A Delegation Batch that runs as a Background Run Batch: its caller can continue before its Agent Run Outcomes are available.
_Avoid_: Async run, detached job, persistent worker

**Foreground Delegation Batch**:
A Delegation Batch whose caller waits until all of its Agent Run Outcomes are available.
_Avoid_: Synchronous run, blocking worker

**Delegation Task Result**:
The caller-facing terminal status, bounded output, and Usage for one Delegation Task. It is available independently of sibling tasks.
_Avoid_: Batch result, completion notice, Agent Run Outcome

**Delegation Completion Notice**:
A Completion Notice for a Background Delegation Batch, sent per task as soon as that Delegation Task Result is available for collection.
_Avoid_: Task result, result payload, progress update

**Delegation Result Collection**:
A Result Collection that returns available Delegation Task Results. It is separate from task completion and can store Delegation Checkpoints.
_Avoid_: Completion notification, result consumption, polling

**Delegation Batch Result**:
The ordered parent-facing result of a Delegation Batch. It has one aggregate model-output bound; each task remains represented, and its bounded final text and Conversation View stay in human details. A temporary Markdown spill holds bounded task text when needed, and each task's final text cut by the model lane spills complete to its own temporary file named in its truncation marker. The full Agent Run Transcript is separate and never enters the tool result.
_Avoid_: unbounded joined output, transcript payload, continuation artifact

**Conversation View**:
The bounded human and model-facing summary of one Agent Run. It retains recent assistant text, steering, and safe tool summaries; it omits full tool output and private reasoning.
_Avoid_: full transcript, replay log

**Agent Run Transcript**:
The complete human-only sequence of finalized Agent Run messages, effective system prompts, and allowlisted lifecycle events. It is separate from Agent Run Progress and parent tool results; raw tool input and output stay hidden until the user opens them.
_Avoid_: model result, diagnostics, conversation summary

**Agent Run Transcript Store**:
The runtime-owned temporary JSONL store for Agent and Reviewer runs registered in the containing session. It has no application cap or restart recovery. It marks a failed capture incomplete, does not stop a run, and removes files at session shutdown.
_Avoid_: persistent session history, replay store

**Mutation-Capable Profile**:
An Agent Profile whose allowed tools can change workspace state. Its Delegation Tasks need a Worktree Claim unless they use the Shared Worktree; only those that hold a lease or use the Shared Worktree can share a Delegation Batch or run in the background.
_Avoid_: Writer agent, unsafe profile

**Shared Worktree**:
The caller's own worktree, used by a Delegation Task that explicitly accepts working there next to the caller and any other agents without a Worktree Claim. Concurrent edits may collide; nothing coordinates them. A Delegation Follow-Up keeps the choice.
_Avoid_: Parent worktree, unclaimed writer, this worktree

**Worktree Claim**:
A Mutation-Capable Delegation Task's exclusive hold on the worktree it works in, from admission until its Agent Run has released its resources. In a linked worktree other than the parent's it is a lease that other sessions and processes respect; in the main worktree or the parent's worktree it is only session-local. It is a coordination rule, not a sandbox.
_Avoid_: Worktree lock, checkout reservation, sandbox

**Read-Only Profile**:
An Agent Profile restricted to tools that cannot intentionally change workspace state.
_Avoid_: Safe profile, inspection-only reviewer

**Plan Critique**:
One run of `/supi-plan-critique`, from taking the text of the Plan Author's last answer verbatim, with the conversation before it as background, to delivering the Plan Critic's closing message inside a fixed frame. A Plan Critique continues the Plan Critic of the latest Plan Critic Checkpoint on the active branch, unless the user asks for a fresh one; nothing is sent after a failure, a cancellation (including a dismissed Ask User form), or an empty closing message.
_Avoid_: Review, plan review, second opinion

**Plan Critic**:
The managed child agent that checks a plan in the session's working directory, first with a fresh context and then each revision in the same conversation. It asks the user through the shared Ask User form and ends each check with a free-text closing message that reports the user's decisions and the questions left undecided. It runs as an Agent Run with a fixed, package-owned policy defined in code. It is neither an Agent Profile nor a Delegation Task: it has no Profile Directory, is absent from the Profile Catalogue and the profile settings, and `agent_run` cannot select it.
_Avoid_: Reviewer, Planner, critic profile

**Plan Critic Checkpoint**:
The Plan Critic's child context saved as a custom entry directly before a delivered closing message, holding only the entries its run added to the Plan Critic it continued. The next Plan Critique on the same branch restores the chain of checkpoints and sends the revised plan with the conversation since the checkpoint.
_Avoid_: Delegation Checkpoint, critic memory, critique history

**Plan Author**:
The agent of the containing session whose last answer a Plan Critique checks. It receives the framed closing message as a user message, verifies the points itself, presents the plan revised where needed, and implements nothing.
_Avoid_: Parent agent, planner, author profile
