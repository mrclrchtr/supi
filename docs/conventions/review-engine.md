# Review engine

Paths below are relative to `packages/supi-review/`.

## Reviewer resources

- Resolve each task's model and thinking level before starting any sibling. `Reviewers.forTask()` supplies the identity for pilot measurement and progress. Open the Reviewers once before creating the workspace; only the returned runner has access to the shared session resources.
- Set Second Opinion limits when creating Reviewers in `src/tool/review_run/execute-support.ts`: a bounded session without retrospectives, codemode or Web tools. Allow Submission Recovery only after a [guard interruption](../../packages/supi-review/docs/adr/0031-guard-review-submissions.md), within the original time budget. Keep these decisions out of the runner and recovery policy.

- Route `src/tool/review_run/child-resources.ts` through the Agent Runtime's `createIsolatedAgentResources()`. Replace Pi's generic coding prompt with the Reviewer Protocol. Retain active tool usage rules. Suppress ambient extensions, context files, skills, prompt templates, themes and discovered system prompts. Repository instructions enter through the packet.
- Use the [investigation tools](../../packages/supi-review/README.md#what-reviewers-can-do), including the headless inspection profile, plus `submit_review`. Keep the five retired target-specific tools out. Missing capabilities leave the remaining tools available; report a Reviewer Capability Warning separately from findings.
- For `review.reviewerCodemodeEnabled` (default off), use [child codemode](child-codemode.md#review) in `on` mode with the same inspection tools and one invocation-scoped classifier/image catalogue shared across Reviewer children. Neither inherit parent codemode settings nor load MCP. Keep both submission and decline model-only. Test opt-in, shared authorization, indirect submission prevention and recovery exclusion.
- With `review.bootstrapCommand`, the engine runs one Dependency Bootstrap before fan-out and sends no bootstrap instruction. Otherwise reviewers may choose one. Keep tests, builds, linters, runtime experiments, nested Pi and nested reviews outside the inspection protocol.

## Workspace materialization

Apply [exact targets and modes](../../packages/supi-review/docs/adr/0014-use-exact-review-targets-and-task-modes.md). Resolve endpoints once to full commits. For a non-ancestor `from`, record `divergedFrom` with the merge base if available and warn in both packet and parent result. Keep the two-dot comparison.

- Omitted or empty target: current filesystem. For a working-tree change, check out exact `from` (default captured `HEAD`) and stage one canonical patch to the frozen filesystem including non-ignored untracked files. The caller index is not evidence.
- Committed change: require explicit `from` and check out exact `to`. Accept a root `from`, reject a root `to`. All-state batches reject explicit `from` and allow a root `to`.
- Recompile the linked workspace through the canonical patch compiler. Record endpoints, uncommitted-change inclusion, expected and observed checkout, patch hashes and changed-path count in the receipt. Later caller edits cannot change Target Evidence.
- With a before commit and changes, write a text diff beside the workspace and index each path's start line. Use a fixed relative path to `target.diff` in the packet for reproducible hashes. Hash the canonical `--binary` patch, not the reading aid.
- Use disposable `@mrclrchtr/supi-agent-runtime/workspace` workspaces locked with `supi-agent:review:`. Review owns the compiler, diff and receipt mapping. `src/workspace/review-workspace-owner.ts` owns the workspace during preparation: steps only throw their reason and never release it. Afterwards pass the prepared Review to exactly one of `executePreparedReview` or `discardPreparedReview`. Report every failed release with its recovery command. Register `registerAgentCleanupCommand()` for manual `/supi-agent-cleanup` recovery rather than auto-pruning.

## Submission grammar

- Require `submit_review` to supply a summary, ordered findings and structured Criteria Coverage. Report Review Mode to the parent. Change findings must be attributable to the target; state findings must concern the criteria in the frozen after state.
- Preserve title, description, `blocksAcceptance`, impact, effort, confidence and optional target-relative location. Count findings by blocking status and impact. Apply [verdict precedence](../../packages/supi-review/README.md#results) in order (`issues`, `incomplete`, `pass_with_findings`, `pass`).
- For `deriveFollowUpVerdict`, apply [reconciliation and verdict](../../packages/supi-review/README.md#review-follow-ups). Reject missing, duplicate, unknown or inconsistent dispositions. Never reopen closed history.

## Checkpoint delivery

Use [Review follow-ups](../../packages/supi-review/README.md#review-follow-ups) for immutable inputs, target and criteria changes, reconciliation, branch selection and retry behavior. Start a new Reviewer Session and disposable workspace; do not reopen a worker or amend a result. Recheck project profile admission. Compare `criteriaChanges` to the direct predecessor in both modes; `changedCriteriaFiles` is change-only.

- Restore only from the active raw parent branch. Capture usable context at task-result readiness, excluding retrospective messages, setup changes and usage. Save native deltas over the restored base, assignment, criteria identity, result, finding references and obligations in parent tool-result `details`. Expose the stable `review-` conversation ID in `details.results[]` and only a `Conversation:` line in model-facing content.
- Use one runtime Run Conversation manager per session for both foreground and background Run Batches ([runtime ADR 0016](../../packages/supi-agent-runtime/docs/adr/0016-own-run-conversation-mechanics.md)). Reserve all continuations together before preparation, including a Review Resume with no prior checkpoint. Running tasks block the same conversation on every branch.
- The runtime derives locks from batches and the active branch. A completed foreground task waits for its stored result or turn end. A completed background task waits for collection on the launch branch, even after a rewind between launch and collection. If the collection lacks an expected checkpoint, collect again. A completion without usable context needs only the stored collection.
- Deliver through foreground `review_run` or background `agent_result`. The runtime reserves each new payload for one call and reconciles reservations through the batch owner. If the predecessor is no longer current, return the report without a checkpoint in either mode. Repeated collection must neither advance twice nor rewind newer checkpoints.
- Release all tasks if the Review breaks off without a batch outcome, even tasks that already completed. Active work and uncollected results are process-local.

## Interrupted inspections

Follow [Review ADR 0029](../../packages/supi-review/docs/adr/0029-resume-interrupted-inspections.md). Keep automatic recovery limits unchanged.

- After a cancellation, timeout, transient provider outage or exhausted guarded submission recovery, expose only an opaque `resumeId` or a safe `resumeUnavailable` reason on the interrupted task. Preserve the status, diagnostics and usage. Store private `interruption` data separately from a completed checkpoint in parent tool-result `details`. Apply checkpoint delivery, branch and retention rules, including collection with `agent_result`.
- Accept `review_run` with `tasks: [{ resume: { resumeId } }]` alone, in foreground or background. Reject overrides, parallel claims and superseded handles. Restore the original assignment and obligations only after reconstructing the identical snapshot. Never persist a patch for reconstruction or silently start a fresh review.
- An interrupted follow-up releases its conversation immediately. A failed Review Resume that captures another interruption waits for delivery like a completed task, except that a timeout always releases the conversation immediately. The same resume can therefore run again before collection. Cancellation and failures without a new interruption also release it immediately.
- Check the resume source at admission. Neither delivery mode rechecks that source if the checkpoint parent still matches. Stored `resumeId` values record delivery; stored `resumedFrom` values record consumption. Keep `resumedFrom` on a successful resume even without a checkpoint. If an extension strips it, the branch loses that consumption record.
- Apply [Review ADR 0030](../../packages/supi-review/docs/adr/0030-resume-second-opinions.md) to Second Opinions in either delivery mode. Consume the interruption on successful delivery without creating a follow-up checkpoint.
- Keep the evidence boundary at the interrupted attempt's packet. Earlier reads delivered during that inspection count; requests without results and predecessor history do not. Validate the original assessment type, including reconciliation and Fix Verification limits. Failure never advances the completed checkpoint.

## Private data boundaries

- Retain bounded lifecycle metadata and redacted provider error summaries by default. Emit one `supi-review` / `review-task` Debug Summary per finished task: lifecycle, usage, outcome, explicit Reviewer Extension Set status and engine-observed `instructionFileUsage` counts. Exclude evidence, paths, arguments and claims about inspected resources.
- Apply [ADR 0008](../../packages/supi-review/docs/adr/0008-opt-in-local-reviewer-replays.md) for parent checkpoint versus private replay retention and redaction. The current tool name is `review_audit`: register once and activate only while Agent tools and auditing are enabled. Default to metadata-only Replay Outline. Require explicit selection for private message or raw JSON access.
