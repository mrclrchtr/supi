---
status: accepted
---

# Separate Fix Verification from full assessment

[#879](https://github.com/mrclrchtr/supi/issues/879) needs the previous reviewer's context without repeating the entire assignment. This is an internal contract until activation. It does not add a Review Mode or change existing calls.

## Decision

Keep three choices distinct:

- **Target extent**: the exact endpoints of the [Review Target](0014-use-exact-review-targets-and-task-modes.md). A fresh review of B→C can pass for B→C, never for A→C.
- **Reviewer continuity**: a fresh assignment or the latest collected Review Checkpoint on the active branch. A continuation keeps its original assignment, repository and pinned base. Changing the assignment or base requires a fresh review.
- **Assessment Scope**: a full assessment covers the entire assigned target; Fix Verification covers only fixes and their effects. Continuing a narrow assignment never broadens its base. No sequence of partial results earns a full Task Verdict.

A task selects exactly one form: fresh, `continue` or `verify`. Reject mixed forms and assignment overrides. A Review Follow-up (`continue`) always reassesses the full assignment. Only a completed `change` task qualifies for `verify`, including a States profile in change mode. A `state` audit can only continue in full.

```json
{"verify":{"conversationId":"review-123","dispositions":[{"ref":"F1","status":"fixed","reason":"Validate before pagination."}]}}
```

Optional caller dispositions name a unique predecessor reference, a claim (`fixed` or `accepted`) and a reason. Reject unknown or duplicate references. Claims are round context, not evidence or assignment edits. Never infer closure from omission.

## Evidence and reconciliation

Record the actual snapshot each round separately from the immutable assignment and retain the last full assessment identity. After full B and partial C against A, inspect C→D in the context of A→D. Freeze the current working tree including uncommitted changes. Require an exact reconstructible predecessor commit and ancestry; do not retain extra snapshots. The Verification Delta guides investigation, never access or finding eligibility.

Check all changes, affected callers and dependencies, regressions and changed criteria. Report both checked and excluded scope. Require [current Target Evidence](0024-require-target-evidence-before-submission-recovery.md), even during recovery. Reconcile each direct finding and carried obligation once: link `open` to a current finding, explain a verified fix (`resolved`), inapplicability or an evidence gap (`unverified`). Only verification adds `accepted`: preserve the remaining limitation and evidence of authorization, even for an original blocker. Unsupported acceptance cannot close a finding. Do not count acceptance as a fix or reopen it without new evidence.

## Results and continuation

Derive the first matching Verification Outcome from validated facts. Keep findings and reconciliation regardless of precedence.

| Condition | Outcome |
| --- | --- |
| Impact cannot be bounded | `full_review_required` |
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

The package exports its extension, not these internal types. The internal checkpoint format can evolve without activating a new caller-facing task. At activation preserve existing inputs and full results. Audit consumers that assume every completed task carries a verdict. If activation breaks a public contract, require a major release, a `BREAKING CHANGE` footer and a migration in the package changelog.
