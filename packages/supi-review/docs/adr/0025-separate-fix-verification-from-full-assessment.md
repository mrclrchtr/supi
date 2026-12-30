---
status: accepted
---

# Separate Fix Verification from full assessment

[#879](https://github.com/mrclrchtr/supi/issues/879) needs the previous reviewer's context without repeating the entire assignment. [#890](https://github.com/mrclrchtr/supi/issues/890) exposes Fix Verification as an explicit `review_run` task, not a new Review Mode.

## Decision

> **Partially superseded by [ADR 0032](0032-verify-a-single-clean-replay.md).** Batch verification can cross one proven clean replay. Peer attribution hints for replacements now include the finding path when available and a short description excerpt.

Keep three choices distinct:

- **Target extent**: the exact endpoints of the [Review Target](0014-use-exact-review-targets-and-task-modes.md). A fresh review of B→C can pass for B→C, never for A→C.
- **Reviewer continuity**: a fresh assignment or the latest collected Review Checkpoint on the active branch. A continuation keeps its original assignment, repository and pinned base. Changing the assignment or base requires a fresh review.
- **Assessment Scope**: a full assessment covers the entire assigned target; Fix Verification covers only fixes and their effects. Continuing a narrow assignment never broadens its base. No sequence of partial results earns a full Task Verdict.

A task selects exactly one form: fresh, `continue` or `verify`. Reject mixed forms and assignment overrides. A Review Follow-up (`continue`) always reassesses the full assignment. Only a completed `change` task qualifies for `verify`, including a States profile in change mode. A `state` audit can only continue in full.

```json
{"tasks":[{"verify":{"conversationId":"review-123","dispositions":[{"ref":"F1","status":"fixed","reason":"Validate before pagination."}]}}]}
```

Optional caller dispositions name a unique predecessor reference, a claim (`fixed` or `accepted`) and a reason. Reject unknown or duplicate references. Claims are round context, not evidence or assignment edits. Never infer closure from omission.

### Verify one complete Review

[#922](https://github.com/mrclrchtr/supi/issues/922) adds a handle for the exact set of checkpoints delivered together. Return `followUpId` in the foreground or collected background report only when every task completed in `change` mode on an exact commit, all checkpoints are available and current on the active branch, and no outcome is `full_review_required`. Otherwise report the reason in `verificationUnavailable`. A resume covers only the interrupted task; it does not recreate the original group.

```json
{"tasks":[{"verify":{"followUpId":"fixcheck-…","dispositions":[{"taskId":"standards","ref":"F1","status":"fixed","reason":"Validate before pagination."}]}}]}
```

Require this as the sole task. Allow a new top-level `target` with the original pinned base. Resolve every original assignment and validate all checkpoints and claims before dispatch. Reject stale, missing, off-branch or incompatible checkpoints; never substitute newer ones, drop tasks or start a full review. A replay ID cannot select checkpoints. Scope each optional disposition to a unique (`taskId`, `ref`) pair: Standards F1 and Spec F1 are independent. Keep separate Reviewer Sessions and partial outcomes. Per-task verification by `conversationId` is unchanged.

## Evidence and reconciliation

Record the actual snapshot each round separately from the immutable assignment and retain the last full assessment identity. After full B and partial C against A, inspect C→D in the context of A→D. For an ancestor commit, keep requiring an exact reconstructible predecessor and include current uncommitted changes. Do not retain extra snapshots. The Verification Delta guides investigation, never access or finding eligibility.

### Amended tips

[#912](https://github.com/mrclrchtr/supi/issues/912) relaxes ancestry only for `verify` between Sibling Commits. An amend replaces the tip, so comparing the new tip to its parent would repeat the original change. Compare the two tips directly instead. Both snapshots must exactly match distinct clean commits with the same sole parent. Require a valid Review Checkpoint chain rooted in a full assessment, the same repository, assignment and pinned base, unchanged Review Criteria including repository instruction files, and verifiable Git objects and patch evidence. An empty correction cannot be verified or transfer a verdict to a new commit. Never substitute a fresh sibling diff for a missing checkpoint.

Apply these checks to each sibling step, even after partial results. For example, after full A→B, verify B→B′ (amend), B′→C (descendant), then C→C′ and C′→C″ (amends). Keep A and the last full assessment throughout. Neither `continue` nor the ancestor path changes.

The shared parent proves neither intent nor scope. The skill checks every change against prior findings and open obligations across all applicable axes, allowing necessary follow-ons. Share only prior finding and obligation titles as attribution hints from other follow-ups in this batch with the same exact predecessor commit and patch, including full follow-ups. Never share verdicts or retrieve other conversations outside the request. If a retry loses those hints and attribution becomes uncertain, require full review. Each Reviewer independently checks attribution and impact from current evidence, including callers and dependencies. For an unrelated change even with bounded effects, or uncertain attribution or impact, submit `unbounded` so `full_review_required` preserves prior obligations.

### All verification rounds

Check all changes, affected callers and dependencies, regressions and changed criteria. Report both checked and excluded scope. Require [current Target Evidence](0024-require-target-evidence-before-submission-recovery.md), even during recovery. Reconcile each direct finding and carried obligation once: link `open` to a current finding, explain a verified fix (`resolved`), inapplicability or an evidence gap (`unverified`). Only verification adds `accepted`: preserve the remaining limitation and evidence of authorization, even for an original blocker. Unsupported acceptance cannot close a finding. Do not count acceptance as a fix or reopen it without new evidence.

## Results and continuation

Derive the first matching Verification Outcome from validated facts. Keep findings and reconciliation regardless of precedence.

| Condition | Outcome |
| --- | --- |
| Impact cannot be bounded or a sibling change is unrelated or cannot be attributed | `full_review_required` |
| Current blocker | `issues` |
| Missing focused coverage or any unverified obligation | `incomplete` |
| Otherwise, including advisory findings only | `verified` |

Persist reviewer escalation as full-only until a full reassessment. Deterministic pre-dispatch gaps such as an unreconstructible predecessor require full review without a submission; recheck prerequisites rather than saving a fabricated assessment. Never restart automatically. Other outcomes may advance on delivery or collection, carrying unresolved obligations. Failure, cancellation and timeout are not assessment decisions and never advance the checkpoint.

Read valid legacy full results as full, never infer a later snapshot from the original assignment. Keep full follow-ups available even when verification lacks evidence. Reject stored mixed results and inconsistent derived outcomes. Keep partial outcomes separate from verdicts in mixed batches, collection, rendering, counts and diagnostics.

### Delivery and escalation

Persist the assessment decision separately from the availability of new Reviewer Session messages, in the same branch-scoped checkpoint chain. A delivered escalation with missing context or an empty delta reuses the last usable context. Releasing the predecessor instead would let a retry bypass the required full assessment. Only a stored full reassessment clears that restriction.

Keep the submitted reconciliation for reporting. When impact is unbounded, it cannot discharge earlier open findings or obligations. Carry those into the full reassessment alongside new findings, without duplicating linked targets. Retain authorized limitations as closed history unless reopened with new evidence.

Derive structured output, model text and UI from the same validated facts, never from rendered text. Project only public fields. Structured results do not change the model-only exposure of `review_run` or `agent_result`.

## Alternatives and compatibility

Advisory paths cannot narrow a full assignment. A smaller fresh diff remains useful without a checkpoint but loses continuity. A flag that silently narrows `continue` risks misrepresenting a mandatory review.

Existing fresh and `continue` inputs and full results need no migration. Callers that request `verify` must distinguish partial outcomes from full verdicts, including in mixed batches. The package exports its extension, not the internal checkpoint types.
