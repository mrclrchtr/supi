# supi-review

Runs caller-defined review tasks over a selected repository state or change through managed, inspection-only Reviewer Sessions. Callers define the tasks but cannot replace the common execution and result protocol.

See also: root `GLOSSARY.md` for project-wide terms.

## Language

**Review Engine**:
The package-owned machinery that resolves review targets, compiles reviewer packets, runs reviewer sessions, and validates their results.
_Avoid_: parent, host, prompt generator, review methodology

**Reviewer Protocol**:
The fixed, package-owned behavioral and delivery rules every Reviewer Session follows independently of its Review Task and repository content.
_Avoid_: system prompt, caller instructions

**Reviewer**:
The model, **Review Thinking Level** and capabilities assigned to one **Review Task** before its **Review** starts. A **Reviewer Session** is one run of a Reviewer.
_Avoid_: reviewer settings, reviewer configuration, agent

**Reviewer Session**:
A managed child agent that executes exactly one Review Task in its Review's shared Review Workspace. It shares the containing Pi process's trust boundary and follows the Reviewer Protocol without per-session write isolation.
_Avoid_: reviewer sub-agent, review sandbox

**Reviewer Run Entry**:
The neutral runtime record for one Reviewer Session in `/agents`. It uses the runtime transcript store, not the Review audit store.
_Avoid_: review task result, Local Reviewer Replay

**Review Workspace**:
A disposable Agent Workspace that freezes one verified Review Target's reviewed state for the concurrent Review Tasks of one Review. It is visible in Git while active and removed best-effort once every task is terminal; later caller edits and reviewer-generated dependency state are not Target Evidence.
_Avoid_: live worktree, per-reviewer checkout, child sandbox

**Review Workspace Receipt**:
The compact post-materialization proof attached to every Review. It records the resolved states, uncommitted-change inclusion, expected and observed checkout, canonical patch hashes, and changed-path count after the linked worktree is reconstructed; it is evidence that children began from the selected target, not a post-review mutation audit.
_Avoid_: workspace path, cleanup receipt, reviewer activity log

**Review Workspace Release**:
The automatic, one-time removal of a **Review Workspace** as soon as its **Review** no longer needs it, whether the **Review** finished, failed or was canceled. A failed release leaves the **Review Workspace** in place and is always reported with a recovery command.
_Avoid_: cleanup, disposal, teardown

**Review Workspace Cleanup**:
The explicit recovery operation, shared with other Agent Workspace owners, that removes registered, marked Review Workspaces once their owning process has exited. For files left without a registration or marker, use the recovery command from the failed **Review Workspace Release**. Workspaces of an active or undeterminable owner are left alone, liveness is advisory, and each removal reports its own outcome.
_Avoid_: automatic pruning, age-based cleanup, transactional cleanup

**Dependency Bootstrap**:
A dependency command inside a Review Workspace when Code Intelligence needs local dependencies. When `review.bootstrapCommand` is configured, the Review Engine runs it once before reviewer fan-out and reviewers receive no bootstrap instruction; otherwise it is reviewer-chosen. Generated state is contextual; Target Evidence mutation is prevented by instruction, not enforcement or post-command checking.
_Avoid_: workspace replication, setup phase, verification command

**Sandboxed Pi Environment**:
An external operating-system or container boundary around the whole Pi process, including Reviewer Sessions and extension tools. It contains only data and credentials acceptable for reviewer-model access and is required rather than supplied or detected by the Review Engine.
_Avoid_: child sandbox, in-process sandbox

**Inspection-only**:
A behavioral protocol that permits repository inspection, read-only retrieval of named Review Criteria Sources, Dependency Bootstrap, and, when Reviewer Web Access is enabled, web research that supports but never replaces Target Evidence, but forbids intentional changes to Target Evidence or Git history. Test verification means inspecting test code and requirement coverage; runtime checks are delegated to the containing Agent. It is not an access-control guarantee.
_Avoid_: read-only, sandboxed, write-protected, runtime verification, web-only findings

**Reviewer Extension Set**:
The package-owned extensions requested for Reviewer Sessions: headless Code Intelligence, plus Pi codemode only when `review.reviewerCodemodeEnabled` is on and Web tools only under Reviewer Web Access. Codemode does not add tools or inherit parent extensions; unrelated extensions and non-extension resources remain excluded.
_Avoid_: ambient extensions, inherited tools, caller-selected extensions

**Reviewer Web Access**:
The opt-in, investigation-only availability of public web and library-documentation tools to Reviewer Sessions, limited to those the containing session currently provides. Web content is untrusted supporting material; it is not Target Evidence.
_Avoid_: web evidence, inherited web tools, research mode

**Reviewer Capability Warning**:
A bounded parent-facing notice that a requested Reviewer Extension Set capability was unavailable and the task continued with its other permitted tools. It is execution provenance, not a finding and does not determine the Task Verdict.
_Avoid_: review finding, provider diagnostic, task failure

**Review Task**:
One independent, caller-defined objective with a stable id and a required **Review Mode**. It may select one **Review Profile** and carries its own result. Only a full assessment yields a **Task Verdict**.
_Avoid_: Reviewer Assignment, Review Track, instruction block

**Review Conversation**:
The Run Conversation that retains Reviewer Session context for one completed **Review Task**, addressed by a stable `review-` reference on the active parent session branch when its checkpoint captured usable context. It is specific to Review and distinct from a Delegation Conversation.
_Avoid_: Delegation Conversation, reviewer fork, audit replay

**Review Resume**:
An explicit continuation of an interrupted **Review Task** on the identical frozen **Review Target** after a cancellation, timeout, transient provider outage or exhausted recovery from an interrupted submission. It preserves the same inspection, **Target Evidence** already received and outstanding obligations without turning a failed attempt into a **Review Checkpoint**.
_Avoid_: **Review Follow-up**, **Submission Recovery Turn**, fresh review

**Review Follow-up**:
An explicit continuation of one successfully completed **Review Task** that starts a new inspection-only **Reviewer Session** on a newly frozen **Review Target** from its saved **Review Conversation**, keeps the original assignment, and reports a new independent **Task Verdict**. Fresh Reviews stay the default, and a fresh sibling never inherits another reviewer's history; only successfully completed tasks qualify.
_Avoid_: review retry, reviewer rerun, Review continuation, resume

**Assessment Scope**:
How much of the assigned **Review Target** the reviewer reassesses: the full assignment or only fixes and their effects. Independent of target endpoints and whether the reviewer has a saved **Review Conversation**. A full assessment of a smaller diff covers only that diff.
_Avoid_: Review Scope, Review Mode

**Fix Verification**:
A partial assessment of a completed `change` task using its **Review Conversation**. It checks predecessor findings, carried obligations, changes and affected interactions against fresh evidence. It never satisfies a full review requirement. See the [assessment rules](docs/adr/0025-separate-fix-verification-from-full-assessment.md).
_Avoid_: Review Follow-up, Finding Verification, fix-only verdict

**Verification Delta**:
The change from the direct predecessor's actual reviewed snapshot to the current frozen snapshot. For a clean replay, distinguish upstream changes from corrections. Neither the delta nor the corrections restrict findings to edited lines.

**Sibling Commits**:
Distinct commits with the same sole parent, such as a reviewed tip and its amended replacement. Their **Verification Delta** compares the two tips directly; their shared parent alone does not establish that the changes are fixes.

**Verification Outcome**:
The partial result of **Fix Verification**, never a **Task Verdict**. In priority order: `full_review_required` for unbounded impact or an unrelated or unattributable correction after an amend or rebase, `issues` for a current blocker, `incomplete` for missing coverage or unresolved evidence gaps, otherwise `verified`. On the base transition only, incomplete criteria, incomplete focused coverage or an unverified finding also take first priority (`full_review_required`), even with a blocker. Later fix checks on the new base use the ordinary order.

**Review Checkpoint**:
The Run Checkpoint of one completed **Review Task** saved with a delivered foreground result or a stored background collection: saved Reviewer Session context, original assignment, resolved **Review Criteria** identity, result, finding references and obligations. Only the latest successfully delivered or collected checkpoint on the active session branch can continue; it follows parent-session retention and is not a Local Reviewer Replay. A completed full assessment that captured no usable new context keeps its report and verdict without a checkpoint or continuation reference, releasing its predecessor for retry. A **Fix Verification** that requires full reassessment must prevent another partial round.
_Avoid_: Local Reviewer Replay, review audit, transcript, cached verdict

**Predecessor Reconciliation**:
Exactly one explained reviewer disposition for each direct predecessor finding and carried **Unverified Obligation**, by stable reference such as `F1`: `open` linked to a current finding, `resolved`, `not_applicable`, or `unverified`. **Fix Verification** also permits `accepted` for a remaining limitation with documented authorization, not a verified fix. Caller claims are separate. Historical entries are not current findings and do not change finding counts.
_Avoid_: rerun findings, historical verdict, finding diff

**Unverified Obligation**:
An `unverified` predecessor finding carried into the next **Review Follow-up** or **Fix Verification**. It is not a current finding, but forces `incomplete` unless a current blocker yields `issues` or **Fix Verification** requires a full review.
_Avoid_: open finding, unresolved history, stale finding

**Review Profile**:
A named selection of **Review Criteria Sources**, reusable criteria and reporting guidance for a **Review Task**. A project can supply its own profile or override fields of a built-in change profile. Neither can change the **Reviewer Protocol** or grant capabilities.
_Avoid_: Agent Profile, Reviewer Profile

**Review Criteria**:
Requirements used to evaluate Target Evidence. They come from the Review Task, from sources it names, and from Repository Instruction Files, and they never have authority over the Reviewer Protocol or Review Task.
_Avoid_: ambient context, task summary

**Review Criteria Source**:
An authoritative issue, specification, repository document or document section from which **Review Criteria** derive. A **Review Task** can select a GitHub issue body or section directly, and a repository file or section directly or through a **Review Profile**.
_Avoid_: shared context, Reviewer Packet

**Review Criteria Change**:
A difference in **Review Criteria** between the current round of a **Review Task** and its direct predecessor **Review Checkpoint**. A **Review Follow-up** reports these inter-round changes for both `change` and `state` **Review Modes**; a `state` **Review Target** still exposes no change inside the audited state.
_Avoid_: changed criteria files, target change, state diff

**Repository Instruction File**:
A configured instruction file (`code-intelligence.instructionFileNames`, by default `CLAUDE.md` or `AGENTS.md`) at the workspace root or in an ancestor directory of a changed or Review Scope path. Every Reviewer Packet carries them as Review Criteria evidence: the root file embedded in full, deeper files as an index with SHA-256 and coverage.
_Avoid_: context file, system prompt, Reviewer instructions

**Criteria Coverage**:
A required completed Review Task statement that the supplied Review Criteria were sufficient for the audit, or that unavailable source detail left coverage incomplete for a stated reason. Incomplete coverage preserves concrete findings but cannot support a definitive pass.
_Avoid_: proof that every source was fetched, task failure, Reviewer Capability Warning, finding count

**Review Scope**:
Caller-supplied workspace-relative file or directory paths that focus every task in a Review on part of the frozen after state. It does not restrict inspection or finding eligibility.
_Avoid_: access boundary, finding boundary, Review Criteria, Review Mode

**Review Mode**:
The required per-task policy that selects the evidence view. `change` requires one non-empty canonical change. `state` audits only the frozen after state and exposes no within-target change information; inter-round **Review Criteria Change** comparisons are separate. The Reviewer Protocol defines finding eligibility.
_Avoid_: Finding Scope, target kind

**Review Thinking Level**:
A user-selected Pi model reasoning level for Reviewer Sessions. When no value is selected, Reviewer Sessions keep the package default. It changes the model's reasoning budget only; it does not change Review Tasks, the Reviewer Protocol, finding eligibility, or inspection permissions.
_Avoid_: review strategy, inspection depth, review effort

**Requested Review Thinking Level**:
The Review Thinking Level selected before the selected model's capability limits are applied. It expresses the user's intended reasoning budget.
_Avoid_: effective level, review strategy, reasoning transcript

**Effective Review Thinking Level**:
The Review Thinking Level that a selected model can use after capability limits are applied. It may be lower than the Requested Review Thinking Level and is the level used by Pi. New Local Reviewer Replays record both levels; older v1 records may not have the requested level.
_Avoid_: configured level, review effort, reasoning transcript

**Finding Assessment**:
The containing Agent's judgment of a single finding at decision time, separating correctness against **Target Evidence** from current relevance to the live checkout. It can leave correctness unverified when no **Finding Verification** took place and is independent of the **Task Verdict** and the decision to fix.
_Avoid_: acceptance, rejection, reviewer rating

**Finding Verification**:
The containing Agent's independent confirmation or refutation of each reported finding against Target Evidence before any mutation. It concludes by presenting the verified findings and asking the user what to do next.
_Avoid_: Reviewer Session, review rerun, fixing

**Review**:
One execution request that supplies a Review Target and a complete set of Review Tasks.
_Avoid_: separate execution mode, review batch

**Primary Review**:
The main **Review** whose **Task Verdicts** stand independently of any **Second Opinion**.

**Second Opinion**:
An independent **Review** of a committed change by a configured reviewer, requested on its own or paired with a **Primary Review**. It starts as a **Background Review** and can resume in either mode.
_Avoid_: recovery attempt, extra primary task

**Review Comparison**:
A **Primary Review** and the **Second Opinions** linked to it for the same frozen change.

**Additional Cause**:
A confirmed underlying problem reported by a **Second Opinion** but not by the **Primary Review**, even if it has since been fixed.

**Exclusive Cause**:
An **Additional Cause** reported by only one participating reviewer slot in a complete **Review Comparison**.

**Background Review**:
A Review whose caller continues once the Review Workspace is frozen and prepared, while its Review Tasks run as one Background Run Batch. Its single Completion Notice arrives when every task is terminal, and the Post-Review Policy applies only to the complete collected result.
_Avoid_: async review, detached review, partial review

**Foreground Review**:
A Review whose caller waits until every Review Task is terminal and receives the result directly.
_Avoid_: synchronous review, blocking review

**Review Indicator**:
The single footer entry that shows Reviews of the current session branch: running Reviews with finished-task progress first, then a Background Review whose result awaits collection, otherwise the latest Review with separate counts for **Task Verdicts** and **Verification Outcomes**. It never combines verdicts into one judgment and does not show whether the checkout changed since that Review.
_Avoid_: review badge, reviewed flag, freshness indicator, aggregate verdict

**Reviewer Packet**:
The canonical, protocol-versioned input compiled for one Review Task from its resolved target, review input, and reviewer model. Each result carries the SHA-256 of the exact packet bytes.
_Avoid_: caller prompt, methodology template, mutable brief

**Review Target**:
A selected repository after state from at most one `workingTree` or `committed` source object. The Review Engine resolves endpoints to exact commits. A `workingTree` source can include staged, unstaged, and non-ignored untracked changes.
_Avoid_: target kind, Review Mode, Current-State Audit, Working-Tree Review

**Target Evidence**:
Repository evidence in a resolved Review Target. A `change` task receives the before and after states; a `state` task receives only the frozen after state.
_Avoid_: caller-checkout evidence, tool-dependent evidence authority

**Task Verdict**:
The Review Engine-derived result for one completed full assessment: `issues` when any finding blocks acceptance; otherwise `incomplete` when Criteria Coverage is incomplete (for a **Review Follow-up**, also when any **Unverified Obligation** remains, even with zero current findings); otherwise `pass_with_findings` for advisory findings or `pass` for none. It includes structured finding counts by blocking status and impact.
_Avoid_: reviewer verdict, run-level verdict, proof of correctness

**Recoverable Submission Failure**:
A failure after a Reviewer Session was accepted and retained usable history but did not produce a valid structured submission. History must retain Target Evidence from a successful inspection or a Reviewer Packet that embeds the target itself. Without it, an early failure can trigger one fresh inspection by a distinct configured recovery model instead. Session creation, preflight rejection, caller cancellation, and timeout are terminal outcomes outside this category.
_Avoid_: partial review, failed verdict, any child failure

**Submission Recovery Turn**:
One same-session, history-only attempt to submit or decline a review after a Recoverable Submission Failure. It cannot inspect more Target Evidence and does not change the original reviewer or Reviewer Packet identity.
_Avoid_: review retry, new reviewer, partial-result extraction

**Replay Outline**:
A bounded stable zero-based message index for one Local Reviewer Replay. It is the default artifact view and exposes navigation metadata without message text, provider error text, tool arguments, tool results, arbitrary message fields, or file paths; selected-message and exact raw JSON views remain explicit private replay access.
_Avoid_: replay summary, failure digest, review result

**Post-Review Disposition**:
A direct user instruction to ask, verify, verify and fix, fix, or only report the findings from the current review. It overrides the Post-Review Policy; generic authorization to edit code is not a disposition.
_Avoid_: Review Task, Review Mode, Agent plan

**Post-Review Policy**:
The configured default for how the containing Agent responds to findings when no Post-Review Disposition exists. It defaults to asking the user. A fixing policy first rejects findings that are refuted, stale, duplicated, incompatible, or not applicable to the live checkout.
_Avoid_: Reviewer Protocol, Review Task, Task Verdict, authority to apply every reported finding

**Review Overview**:
The compact model-facing result of a full or partial Review. It lists individual findings with blockers first, then by file and line. Each `[taskId#position]` keeps the original task position, distinct from a stable follow-up reference such as `F1`. Each entry points to its lines in the **Review Report Spill File**.

**Review Report Spill File**:
A private temporary file with the complete parent-facing report, regardless of report length. The containing Agent can read one finding at a time with a 1-based line offset and a line count. The OS temporary-file purge owns its lifetime.
_Avoid_: Review Output Artifact, review_output, transcript, permanent report

**Child Lifecycle Trace**:
A bounded, ordered diagnostic record of lifecycle transitions for one child session. It contains allowlisted control metadata and may contain bounded, redacted provider-owned error summaries. It never contains assistant conversation, repository evidence, tool arguments, or tool results.
_Avoid_: recent events, event log, child transcript, telemetry

**Review Debug Summary**:
A compact per-task Debug Event containing trustworthy lifecycle, usage, outcome, and explicit Reviewer Extension Set status without repository evidence or tool arguments. It does not claim which resources were inspected or that an LSP provider was ready.
_Avoid_: Local Reviewer Replay, reviewer conduct audit, LSP readiness report

**Child Run Outcome**:
The typed result of running one isolated Reviewer Session: a `success` carrying the structured `value` and aggregate usage, or a `canceled`, `timeout`, or `failed` outcome carrying bounded Child Failure diagnostics. It is substrate-level — it carries no model id, Reviewer Capability Warning, or audit reference; adapters attach those when mapping it to a run result. `session-creation-failed` is a diagnostics-free `failed`.
_Avoid_: reviewer output, run result, result-builder callbacks

**Local Reviewer Replay**:
A private local artifact for tuning a Reviewer Session. It retains provider-visible messages and tool output, packet/protocol text, timing, usage, and the Review Workspace Receipt for seven days; thinking blocks and thought signatures are omitted. It is disabled by default; enabling `review.auditEnabled` records every task and activates `review_audit` immediately while Agent tools are on. The shared runtime transcript has separate containing-session retention and does not use this setting. A **Review Checkpoint** has separate parent-session retention and is not a Local Reviewer Replay.
_Avoid_: normal review output, child diagnostics, permanent transcript
