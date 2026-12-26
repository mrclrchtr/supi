# Background delegation design

Status: Implemented. This document defines the approved behavior.

## Scope

- Let the parent continue while read-only Delegation Tasks and isolated writers run. An isolated writer is a Mutation-Capable Delegation Task that holds a lease on its own linked worktree ([ADR 0013](adr/0013-admit-parallel-writers-under-worktree-claims.md)).
- Keep Agent Profile policy, admission, capacity, Delegation Checkpoint format, and the result format in `supi-agent`.
- A Background Delegation Batch is a Background Run Batch owned by `supi-agent-runtime` ([runtime ADR 0014](../../supi-agent-runtime/docs/adr/0014-own-background-run-batches-and-result-collection.md)). The runtime owns session and launch-branch ownership, Completion Notice scheduling and delivery, parent-abort handling, waiting, Usage receipts, and shutdown. `supi-agent` hands it each admitted batch with per-task notice granularity.
- The runtime registers `agent_result` and `agent_cancel` once per Pi runtime and owns their names, parameters, guidance, handle checks, and collection ordering (wait, revalidate, assemble output, reserve Usage). `supi-agent` supplies the Delegation Batch Result, the cancellation result, Delegation Checkpoints at collection, the rendering, and the model-facing cancellation text. Both tools stay active when the Agent Run tool setting turns `agent_run` off.
- Reuse Agent Run lifecycle controls, the session registry, and `/agents` from `supi-agent-runtime`.
- Review is a second owner of Background Run Batches with once-per-batch notice granularity (Review [ADR 0018](../../supi-review/docs/adr/0018-run-reviews-in-the-background-by-default.md)). Its execution and admission policy stay in `supi-review`; this document does not define them.
- Worktree Claims and admission stay in `supi-agent`. Leases, inventory, and cleanup use the runtime Agent Workspace mechanics ([runtime ADR 0001](../../supi-agent-runtime/docs/adr/0001-own-session-mechanics-not-resource-policy.md)).
- Do not add durable workers, restart recovery, sandboxing, or mitigations for resources a worktree shares.

## Execution policy

| Condition | Default | Explicit foreground | Explicit background |
| --- | --- | --- | --- |
| Read-only, isolated-writer, or Shared Worktree batch in TUI or RPC | Background | Supported | Supported |
| Single-task batch with a writer in the main worktree or the parent's worktree, in TUI or RPC | Foreground | Supported | Reject before starting |
| Valid batch in print or JSON mode | Foreground | Supported | Reject before starting |

- Keep the current maximum of four Delegation Tasks per batch.
- A writer in the main worktree or the parent's worktree, including a writer without `new.cwd`, takes a session claim and requires a single-task batch. A writer in any other linked worktree takes a lease and can share a batch with other writers and read-only tasks.
- A task with `new.sharedWorktree: true` runs in the parent's cwd and neither takes nor checks a Worktree Claim, so any number of them run beside each other, beside an exclusive writer, and in the background ([ADR 0020](adr/0020-let-writers-share-the-callers-worktree.md)). The flag excludes `new.cwd` and `new.worktree`, and follow-ups keep it.
- Reject the whole batch before any task starts when two writers resolve to one worktree, including through a subdirectory or symlink, when an active claim of the session holds it, or when it carries a foreign, live, or orphaned SuPi lock. Name the holder. Point an orphaned SuPi lock to `/supi-agent-cleanup`.
- Reserve claims and leases with the capacity reservation. Release each task's claim and lease once that task's own run has disposed its resources, even while its siblings keep running; release claims of a batch that never started when the start fails. When a start conflicts only with claims of tasks that have returned their result (for example during a retrospective), wait up to 60 seconds for their release, then resolve again. Unlock a caller-provided worktree, but never remove it.
- A Delegation Follow-Up claims its saved working directory, or the parent's when none was saved, under the same rules.
- Validate all profiles, models, instructions, mode, Worktree Claims, and capacity before starting any task.
- A background start returns a batch handle and task identifiers after admission and registration. It does not wait for child setup or results.
- Report initial task status as starting, not ready or completed.
- A background run shares the parent's working directory unless `new.cwd` names a worktree of the same Git repository, or `new.worktree` lets `agent_run` create one for a writer ([ADR 0014](adr/0014-create-kept-agent-workspaces-for-writers.md)). Read-only does not mean a frozen snapshot. Parent edits can change what a child observes. A writer's Delegation Task Result names its working directory.
- A lease is behavioral, not a sandbox: `bash` can leave its worktree. Worktrees of one repository still share Git refs, the stash, Git config and hooks, ports, temporary directories, global config, and the package store.
- Plain Git worktrees, Worktrunk worktrees, and colocated jj workspaces are linked worktrees and can be leased. GitButler lanes and non-colocated jj workspaces cannot.

## Capacity

- Default to four active Agent Runs started through `agent_run` per containing session.
- Count foreground and background runs together, writers included. Do not count Reviewer Runs against this limit.
- Expose the positive-integer limit through global and project settings.
- Count starting and stopping runs until their owned resources are disposed.
- Reserve capacity for the whole batch before starting any task. Concurrent starts must not overbook slots.
- Reject a batch that does not fit. Include bounded capacity and active-batch information in the failure.
- Do not queue tasks or start only part of an admitted batch.
- Lowering the limit does not cancel existing runs. Reject new starts until they fit.

## Tool interface

### `agent_run`

Keep `tasks` and `sharedContext`. Add optional `mode: "background" | "foreground"` with the defaults in the execution table.

- Foreground returns the final Delegation Batch Result and its Usage.
- Background returns a session-local batch handle, task identifiers, and initial status.
- The background start result does not report child Usage.
- Each task uses exactly one selector: `new: { profile }` or `continue: { conversationId }`. A follow-up keeps the saved Profile ID and uses current profile policy.
- Reject both or neither selector with `Choose exactly one of new or continue.` Identify the task by its array index. Keep the schema constraints and Pi's optional-null handling unchanged.
- A started run returns its conversation reference in progress and result output. Use `agent_list` to find saved references on the active branch.

### Saved conversations

Each completed foreground `agent_run` result can store a child-context checkpoint in tool-result details. Background work stores its checkpoint only when `agent_result` stores the collection. Collect completed background work before continuing its conversation. Repeated collection does not repeat a checkpoint that Pi has already stored.

The runtime reconstructs Delegation Checkpoint chains from the raw active parent branch, derives conversation locks from that branch and the Run Batches, and coordinates checkpoint delivery ([runtime ADR 0016](../../supi-agent-runtime/docs/adr/0016-own-run-conversation-mechanics.md)). Checkpoint records are copied with parent branches and clones. They do not create child session files. Parent session files and exports can include child history. See the [resumable conversation design](resumable-conversations.md) for the full record, branch, and validation contract.

### `agent_result`

```ts
agent_result({ batchId, wait: false })
agent_result({ batchId, wait: true })
```

- Omitted `wait` means `false`.
- Without waiting, return the completed task results and the status of pending tasks.
- With `wait: true`, wait until every task in the batch has a terminal outcome.
- Keep task order equal to input order.
- Result reads are repeatable. Collection does not delete results.
- Show `Already collected; no new Usage.` when all available results, their checkpoints, and their Usage are already stored. Keep pending status visible when siblings remain active. Do not show this notice for empty results, unstored concurrent collections, or retries that must store missing checkpoint data or Usage.
- Return bounded task output, failure information, and a clear complete or pending state.
- Reuse aggregate output limits and spill behavior. Keep full transcripts out of model-facing results.
- Only this tool reports Usage for background tasks, under the accounting rules below.
- Reject unknown, expired, or wrong-session handles. Do not expose results to a branch that does not contain their launch.
- Guidance must prohibit repeated polling. Use completion notices or an explicit wait instead.

### `agent_cancel`

```ts
agent_cancel({ batchId })
```

- Request cancellation of active tasks in the identified background batch.
- Repeated cancellation is harmless. Report whether stop was requested or the batch was already terminal.
- Do not treat a stop request as proof that cleanup has finished.
- Do not report child Usage through cancellation. Retain terminal results for `agent_result`.
- Keep model-controlled steering out of this change. Human steering and selected-run stop remain in `/agents`.

## Completion delivery

- Make each task result available when that task finishes. Do not wait for sibling tasks.
- A Delegation Completion Notice contains batch and task identifiers, terminal status, and a direction to collect results. It does not contain task output or Usage.
- Combine notices when several tasks finish before delivery.
- Deliver notices through Pi custom messages with steering delivery. A busy parent receives them at the next safe turn boundary; an idle parent can start a new turn.
- Do not interrupt an executing parent tool.
- Deliver each completion notice at most once within the active ownership scope. Repeated result reads must not generate notices.
- Before the next model request, omit queued or retained notices when all named tasks have successful stored collections on the active raw branch. Failed or unstored collections do not suppress notices. This context filter does not rewrite the human transcript.
- Failures and timeouts are terminal results and can notify the parent. Provider-reported errors use `provider-error` and a bounded canonical reason when available. Quota or credit failures remain distinct from rate limits. Missing Usage alone is not a failure signal.
- User-requested cancellation must not itself start another parent turn.
- Prevent completion-before-start-return races from producing an orphan notice. Establish the batch identity and launch ownership before delivery.

## Cancellation and ownership

- The containing session owns background batches. A completed starting tool does not release them.
- Normal parent completion does not cancel active background batches.
- `@mrclrchtr/supi-agent-runtime` owns the session's Background Run Batches for every owner package, including Delegation Batches. Parent abort requests cancellation of every owner's active Background Run Batches in that session. The [grouped launch exception](../../supi-agent-runtime/docs/adr/0015-preserve-registered-siblings.md) protects already registered Reviews during a grouped start, never Delegation Batches.
- Pi does not identify the abort source. Apply this rule to Escape, RPC abort, and other parent aborts equally.
- After parent abort, pause automatic completion delivery until a later user-originated prompt. Retain completed and canceled task results and Usage for later collection.
- Do not restart stopped parent work because a completion races with cancellation.
- Parent abort also cancels a pending `agent_result` wait. Observe active parent cancellation promptly; do not wait for parent settlement to release a blocked result wait.
- Stopping one run through `/agents` does not pause notices from other runs. Its canceled result must not itself start a parent turn.
- Idle Escape retains Pi's existing editor, autocomplete, and dialog behavior. It does not cancel children through a parent-abort event.
- Use existing `/agents` controls to stop selected runs while the parent is idle. Do not add `/agent-stop`, replace the editor, or install a global Escape handler.
- Stop owned runs on reload, session replacement, and session shutdown. Suppress late delivery from the old session.
- Keep uncancelable startup awaited. Cancellation can wait for Pi setup before disposal; do not promise a hard startup-stop deadline.

## Branches and retention

- Associate each batch with the stored launch on the active conversation branch.
- Keep the batch while the active branch contains its launch.
- After tree navigation abandons that launch, cancel active tasks and suppress delivery on the new branch.
- Check raw branch ancestry. Compaction alone does not abandon the launch.
- Keep bounded results and accounting state until the containing session closes. Do not impose an independent short result expiry.
- Retain canceled results for inspection and for collection if their originating branch is active again.
- Keep full human-only transcripts under the existing runtime retention policy.
- Batch handles, active runs, and uncollected results do not survive session shutdown or restart. Saved conversation checkpoints remain in the parent history.

## Usage accounting

- Report a background task's complete Usage on the first collection whose Usage Pi stores.
- Include successful, failed, timed-out, and canceled tasks that incurred Usage.
- Do not report Usage for pending tasks.
- Repeated or concurrent collection must not count the same task twice.
- Use stored collection receipts to distinguish reported from unreported Usage. Merely preparing a tool result is not proof that Pi stored it.
- An aborted or failed collection without stored Usage must remain unreported. If a result hook marks delivery as failed or replaces details but Pi still stores the prepared Usage, count it as reported. Retry the output without charging that Usage again.
- Foreground Usage remains on the original `agent_run` result and must not be counted again through background collection.
- Mark uncollected terminal Usage clearly in `/agents`. Pi's parent totals are incomplete until collection.
- If a result is never collected, accept that its Usage is absent from Pi's parent totals. Do not hide this limitation.
- Do not cast Pi's read-only extension session manager to a mutable manager. Do not fabricate tool results or compaction entries for accounting.

## Verification requirements

- A background start returns before a controlled child completes; foreground still waits.
- Invalid input, unavailable background mode, invalid profiles, Worktree Claim conflicts, and insufficient capacity start no task.
- Isolated writers start in the background, notify, and are collected; a mixed batch of writers and read-only tasks runs.
- Duplicate worktrees, subdirectory and symlink aliases, cross-batch conflicts, foreign and orphaned locks, several writers in the parent's worktree, and background in the parent's worktree are rejected.
- A foreground writer in the parent's worktree runs next to an isolated background writer.
- A lease is held while its run stops and released after every terminal path; the worktree is kept.
- Follow-ups claim their saved working directory again.
- Concurrent batch starts cannot exceed the session limit. Reviewer Runs do not count against it.
- Fast tasks notify and can be collected while siblings remain active.
- Collection supports partial results, repeated reads, and an explicit full-batch wait.
- Usage is counted once across repeated, concurrent, canceled, and failed collection paths.
- Startup failure, runtime failure, timeout, and cancellation retain terminal results and any Usage.
- Completion notices handle busy and idle parents without polling or duplicate delivery.
- Parent abort cancels background batches and prevents completion from restarting the parent.
- Normal parent completion does not cancel background batches.
- Selected-run stop remains selected-run-only; batch cancellation stops its active tasks.
- Reload, session replacement, branch abandonment, and shutdown cannot leak results into another context.
- Compaction preserves launch ownership. Switching away and back does not restart canceled tasks.
- Print and JSON default to foreground and reject explicit background requests, for isolated writers too.
- Idle Escape, autocomplete, dialogs, and `/agents` retain their existing input behavior.
- Output remains bounded, and full transcripts remain outside parent model context.

## Evidence

- `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md`: tool results, custom messages, lifecycle boundaries, modes, and context invalidation.
- `node_modules/@earendil-works/pi-coding-agent/docs/sdk.md`, `node_modules/@earendil-works/pi-coding-agent/docs/message-types.md`, and `node_modules/@earendil-works/pi-coding-agent/docs/session-format.md`: session ownership and Usage records.
- `node_modules/@earendil-works/pi-coding-agent/docs/keybindings.md` and `node_modules/@earendil-works/pi-coding-agent/docs/tui.md`: editor input and UI ownership.
- Installed Pi `dist/core/extensions/types.d.ts`: extension message delivery, read-only session access, abort settlement, and tree events.
- Installed Pi `dist/modes/print-mode.js`: session disposal after supplied prompts.
- Installed Pi `dist/modes/interactive/interactive-mode.js`: Escape behavior when the parent is idle.
- [Earlier foreground decision](adr/0008-keep-agent-runs-foreground-and-awaited.md).
- [Accepted background decision](adr/0010-own-background-delegation-in-the-containing-session.md).
- [Worktree Claims decision](adr/0013-admit-parallel-writers-under-worktree-claims.md).
- [Runtime-owned Background Run Batches](../../supi-agent-runtime/docs/adr/0014-own-background-run-batches-and-result-collection.md).
- `packages/supi-agent-runtime/src/background/`: the Background Run Batch controller and Usage receipts. `packages/supi-agent-runtime/src/tool/`: the `agent_result` and `agent_cancel` tools. `packages/supi-agent/src/delegation/controller.ts`: Agent admission and checkpoints. `packages/supi-agent/src/delegation/worktree-claims.ts`: Worktree Claim resolution. `packages/supi-agent-runtime/src/workspace/`: leases and cleanup. `packages/supi-agent/src/tool/agent_result/` and `agent_cancel/`: the Delegation result formats and rendering.
