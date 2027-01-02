<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-review">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-review/assets/social-preview.png" alt="SuPi Review" width="100%">
  </a>
</div>

# @mrclrchtr/supi-review — Independent Code Reviews for Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-review)](https://www.npmjs.com/package/@mrclrchtr/supi-review)

The [Pi coding agent](https://github.com/earendil-works/pi) gets up to four independent reviewers that inspect one frozen copy of your Git changes against criteria you name, such as your coding standards or an issue. After a change review, you can ask the same reviewer to reassess the full assignment or check just the fixes and their effects.

| | |
|---|---|
| For | You and your agent: the agent uses 3 tools, `review_feedback` when you turn on **Review pilot**, and `review_audit` when you turn on **Local reviewer replay**. You get a footer indicator, the `/agents` viewer, and a **Review** page in `/supi-settings`. |
| Context cost | ~2,600 tokens in every request, ~200 of them shared with `supi-agent`; the opt-in tools add ~450 and ~350, plus ~200 with one pilot slot (more for additional slots). Each primary review runs 1 to 4 reviewer sessions, plus one separate session per second opinion ([details](#context-cost)) |
| Needs | Git and a repository with at least one commit. Optional: GitHub CLI (`gh`) for issue criteria. |
| Status | Beta, opt-in: not in the Recommended release stack. Interfaces can change. |

## Install

```bash
pi install npm:@mrclrchtr/supi-review
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

## Usage

### Ask the agent

Ask for a review in normal words, and name the criteria:

- "Review my uncommitted changes against the repository standards."
- "Review this branch against issue #287: one task for the spec, one for the standards."
- "Audit `packages/api` for unchecked error paths."

Install the `code-review` skill with `npx skills add mrclrchtr/supi -a pi --skill code-review`. If Pi is running, enter `/reload`. Ask for a review since a commit or branch.

This SuPi-specific skill requires `review_run` with built-in change profiles. If they are missing, install or update `supi-review` and run `/reload`.

The skill checks repository standards and, when available, the spec. It adds a reviewer for changes to status or state fields, calls to external systems, or multi-step writes. That reviewer checks what happens in each reachable state.

The agent calls `review_run` with a Git target and one to four review tasks. Each task gets its own reviewer session. All tasks of one review inspect the same frozen copy, so later edits in your checkout do not change what they see.

**Targets.** A review inspects one of these:

- the current files, including staged, unstaged, and untracked files that Git does not ignore
- committed state, from one commit to another commit (`HEAD` when not given)

**Review modes.** Each task has one mode:

- `change` reviews what changed between the two states. It reports problems that the change causes, and problems in changed code that already existed.
- `state` reviews the files as they are after the change, for example for an audit. It can report any problem that matches its criteria.

For branch work, the start point must be the merge base (`git merge-base main HEAD`), not the tip of the base branch. If the agent uses the tip, commits that landed on the base branch later show as reversed changes. The review then still runs and warns about the divergence.

The agent can also give a list of paths to focus on. Use repository-relative paths as written: `@docs` and `docs` name different directories. The paths focus every reviewer; they do not limit what a reviewer may inspect or report.

### Reuse review criteria

Change reviews have three built-in profiles without project setup: `standards` checks documented rules and possible code smells, `spec` checks the supplied requirements, and `states` traces transitions, upgrades, concurrent changes and failures. The reviewer receives the selected method directly. Supply the actual spec and applicable project rules as task sources or instructions.

A trusted project can override a built-in by ID. Adding only `sources` keeps the built-in method; setting `instructions` replaces the method **and its references**. State reviews use only project profiles or inline instructions, never the built-in method.

For example, create two profiles at the repository root:

```text
.pi/supi/reviews/
├── standards/profile.json
└── storybook-rules/
    ├── profile.json
    └── INSTRUCTIONS.md
```

In the standards manifest, select a section of your quality guide:

```json
{
  "description": "Check engineering standards.",
  "sources": [{ "path": "docs/quality.md", "section": ["Frontend", "Tests"] }]
}
```

Set the storybook-rules manifest to `{"description":"Check component stories.","instructions":"INSTRUCTIONS.md"}` and write the review guidance in `INSTRUCTIONS.md` beside it. A profile needs sources, that explicit file reference, or both. It cannot grant tools or change the reviewer protocol.

Run `/reload`, then ask: “Review my changes against HEAD with standards and storybook-rules in parallel. Focus the second task on keyboard navigation.” The agent can send this to `review_run`:

```json
{
  "tasks": [
    { "id": "quality", "mode": "change", "profile": "standards" },
    { "id": "stories", "mode": "change", "profile": "storybook-rules", "instructions": "Focus on keyboard navigation." }
  ]
}
```

- Use lowercase kebab-case IDs starting with a letter (up to 64 characters). The first 32 valid IDs alphabetically and their descriptions (1–200 characters) appear in the tool declaration. Run `/reload` after adding or removing a project profile, even when it overrides an existing built-in ID. Until then the previous selection remains in effect. Reload for new descriptions too. Only listed IDs can run, even against older commits.
- Each review reads selected project profiles and repository files from the frozen target, not the live checkout. Rule edits need no reload. Change reviews name modified profile and rule files, even for edits outside the selected section.
- Tasks can add sources with or without a profile. Explicit instructions take precedence over profile guidance. For repository sources, use repository-relative UTF-8 files (up to 4 MB each). Sources may follow up to 40 relative symlinks, provided every step stays inside the frozen snapshot and outside `.git`. Profile manifests cannot use symlinks. Omit `section` for the whole file, or give a unique suffix of the heading path. Match spelling, case and inline Markdown exactly, without heading markers. Subsections are included.
- **GitHub issues.** Ask “Check the Acceptance section of `owner/repo#123` and the test standards in our quality guide.” A task can mix files with whole issue bodies or sections selected by the same heading rules. Project profiles can only name repository files. Use `gh` with access to the issue on github.com. URLs, pull requests and comments are not issue sources.
- Missing files, inaccessible or empty issues, missing or ambiguous headings, and more than 100,000 additional UTF-8 bytes per task stop the entire review before reviewers start. Overlapping selections count once. The private replay includes the selected criteria, with package files identified separately by profile, path and SHA-256. An invalid project override never falls back to the built-in method.

SuPi fetches each issue once before reviewers start. Even for a historical commit, a new review, `continue` or `verify` uses the latest body. The task result and full report identify the issue, retrieval time, selections and SHA-256 checksums of the body and selected text, even without a saved conversation. Follow-ups report checksum changes, not text diffs or changes in retrieval time. Retry temporary failures with the previous conversation. After an issue transfer or repository rename, start a fresh review with the new reference.

### Background reviews

In the interactive TUI and in RPC mode, an agent-started review runs in the background by default. The agent gets a handle and continues; a notice normally arrives when all tasks are done, and the agent then gets the report with `agent_result`. You stop a review with `agent_cancel`, or stop a single reviewer in `/agents`. If you stop the batch or all reviewers are canceled, no notice arrives. Ask the agent to collect the batch with `agent_result` and `wait: true` before leaving the session. A background review stops when you reload, resume, switch the session, or leave the session branch where it started; it does not survive a restart.

In print and JSON mode, reviews run in the foreground.

### Results

Each full assessment gets its own verdict. [Fix Verification](#fix-verification) returns a partial result instead. The package does not combine them into one judgment:

- **issues**: at least one finding blocks acceptance
- **incomplete**: the reviewer could not cover all criteria
- **pass with findings**: only non-blocking findings
- **pass**: no findings

For both short and long reports, `review_run` and `agent_result` show the agent a compact overview, including for partial results. It lists each finding separately, with blockers first, then by file and line. Each entry shows the title, location when available, blocking status, impact, effort and confidence. `[taskId#position]` identifies the finding in the task's original order, not its place in the overview. A reference such as `F2`, when present, is for follow-ups.

The built-in `standards` profile puts optional design advice at the start of the task summary. The overview previews the summary for `standards` change reviews and links to its full text. Advice alone does not count as a finding or trigger a fix. A concrete problem or a rule violation can still warrant a fix even if it does not block acceptance.

The full file includes task summaries, reconciliation reasons and verification evidence. The agent uses `read` with the report path and the summary or finding's line range (`offset` starts at 1; `limit` counts lines) to get the full explanation. The overview says if it cannot list all findings. If the file cannot be written, the agent gets the report inline instead, with a warning if it was cut short. The same verification rules apply in all cases.

When a review has findings, the agent asks you what to verify or fix. Change this with **After review** (see [Settings](#settings)). A direct instruction from you always has priority.

### Resume an interrupted review

After a cancellation, timeout, temporary provider outage or exhausted recovery following a submission guard interruption, ask the agent to resume only the interrupted reviewer. For a background review, first collect the result with `agent_result`. On the same session branch, the agent can use the interrupted task’s `resumeId` with `review_run`: `tasks: [{ resume: { resumeId } }]`. Run it alone, in the foreground or background, without changing the assignment or target.

The reviewer keeps the evidence it already received and finishes the outstanding checks. This works for initial reviews, second opinions, follow-ups and Fix Verification. Other reviewers do not run again. An interruption is not a verdict. If SuPi cannot save usable evidence, the result explains why. If the reviewer is interrupted again, use the new ID when available.

A second opinion keeps its original model, thinking level and slot. The resume summary shows the assigned model, effective thinking level and time budget. Expand it to see the original and linked primary Review IDs when available. Each resume gets the slot’s current time limit, even if the slot now selects another model. If the slot is missing or invalid, SuPi uses the last valid limit. A linked second opinion requires **Review pilot** to be on. The pilot counts each attempt separately, but only the completed review can contribute findings.

Saving and resuming an interrupted review require a trusted project (`/trust`). SuPi must reconstruct the exact snapshot and match the original criteria, including any GitHub issue sources. It does not save a patch to restore uncommitted edits. If the snapshot or saved context is unavailable, ask for a fresh review. You cannot resume an attempt that is already running or superseded. Authentication and quota failures alone do not qualify. If one prevented a guarded submission from recovering, restore provider access before resuming the inspection.

### Review follow-ups

A completed task result includes a conversation reference (`conversationId`) when its Reviewer Session captured usable context for a checkpoint. To have the same reviewer reassess the **entire original assignment**, ask the agent to follow up on that reviewer, or pass `tasks: [{ continue: { conversationId } }]` to `review_run` with a new target. Fresh reviews stay the default: use a fresh review for independent judgment, a different comparison base or changed task inputs, and follow up only to have the same reviewer recheck earlier findings. Failed, canceled and timed-out tasks have no conversation reference. A completed task whose Reviewer Session captured no usable context keeps its report and verdict without a conversation reference.

- **Selection and scope.** A follow-up keeps the original task id, mode, instructions, profile, sources, scope, shared context and repository; `continue` tasks accept no other task fields. A Review can mix follow-ups with fresh tasks. A fresh sibling on the same target inherits only the batch scope and shared context, never another reviewer's history. Follow-ups in one Review must agree on repository, scope and shared context, and change follow-ups share one pinned before commit.
- **Targets and criteria.** The Review freezes a new target, then reads the current profile contents, criteria sources and repository instruction files. For a `change` follow-up, omit `from` from the target or supply a ref that still resolves to the original before commit; an unavailable base requires a fresh review. An empty change fails. For a different base, see [Fix Verification](#fix-verification). A `state` follow-up stays state-only and rejects `from`. Changed, added or removed criteria and instruction files appear in the packet and report for both modes; missing or unusable required inputs fail and keep the earlier conversation usable.
- **Reconciliation and verdict.** The reviewer reconciles every direct predecessor finding and carried unverified obligation by stable reference (`F1`, …) with one explained disposition: `open` (linked to a current finding), `resolved`, `not_applicable`, or `unverified`. Current findings display the same per-task `F#` reference in reports and the expanded TUI. Earlier entries are not current findings and do not change finding counts. For a follow-up, incomplete Criteria Coverage or a carried unverified obligation gives `incomplete` even with zero current findings, unless a current blocking finding gives `issues`.
- **Collection and history.** In the background, collect a completed Review with `agent_result` before you continue one of its tasks. Each collection marks task results as new or repeated on the current branch. Repeated results keep their original assessment without adding usage or advancing the conversation again. A failed, canceled or timed-out follow-up keeps the previous conversation usable. A completed follow-up that captured no usable context still reports its verdict and findings without a conversation reference, releases its predecessor for a retry, and leaves siblings unaffected. A running follow-up blocks another advance on every branch until it stops. After it finishes in the background, collect its result on any branch containing the launch, even if you already collected it on another branch. Rewind before the launch to continue without that result. The latest conversation on the active session branch can continue after you reopen the session and follows Pi's branches, forks and clones; a reference that is off-branch or whose saved data is missing or damaged fails instead of starting a fresh reviewer.
- **Evidence.** Earlier messages, tool results and reported test claims are history, not current Target Evidence. The reviewer inspects the new frozen target for the whole assignment, including callers and regressions outside the earlier fix. A direct follow-up that submits without current Target Evidence gets one correction before the task fails. The Post-Review Policy still applies: verify current findings against your live checkout.

### Fix Verification

Ask “Check the pagination fix and its effects with the same reviewer.” For a completed `change` task (including the `states` profile), the agent can call `review_run` like this:

```json
{"tasks":[{"verify":{"conversationId":"review-123","dispositions":[{"ref":"F1","status":"fixed","reason":"Validate before pagination."}]}}]}
```

Use the latest conversation on this branch. Collect background results first with `agent_result`. Optional `dispositions` explain which findings you consider `fixed` or `accepted`. Give each reference once. These claims do not change the assignment or prove a fix. The reviewer needs evidence of authorization to accept a limitation and does not count it as fixed. An explicit approval of that limitation in the selected issue text suffices if it names the decision maker. The reviewer does not verify their identity.

To check fixes with **all reviewers from one review**, ask “Have all three reviewers verify the fixes against the new tip.” The foreground report or collected background report gives the agent one `followUpId` when every task completed in `change` mode on an exact commit, each saved checkpoint is available and current, and no reviewer required full review. Otherwise, `verificationUnavailable` explains why.

The agent uses that handle alone with the new target. Each reviewer keeps a separate assignment and result, so identify findings by task and reference (for example, Standards F1 and Spec F1). If any checkpoint is stale, missing, off this branch or incompatible, no reviewer starts. Resuming a failed task does not regroup it with the others. You can still request an individual follow-up when eligible.

The reviewer checks earlier findings, unresolved evidence gaps and all changes since the last reviewed snapshot, including effects on unchanged callers, dependencies and criteria. For example, after a full A→B review and a B→C verification, the next verification checks C→D in the context of A→D. A later `continue` at E reassesses A→E.

With **Review pilot** enabled, an unchanged open advisory can keep its previous assessment. The reviewer still checks its effects and explains why nothing changed. The agent skips repeat assessment only for an exact, unambiguous match previously confirmed and relevant on this branch. The report links to that assessment and keeps the evidence available. Check current relevance before acting. Blockers, changed findings and uncertain matches still need attention.

**Partial results never count as a full pass.** The report distinguishes what was checked from what was not reassessed. `full_review_required` takes priority if the reviewer cannot bound the impact. When a check crosses a rebase, `full_review_required` also takes priority over a blocker if criteria coverage is incomplete, focused coverage is incomplete or a finding remains unverified. This outcome blocks another verification until a full reassessment, even after a reload. No review restarts automatically.

Otherwise, a blocker gives `issues`; a coverage or evidence gap without a blocker gives `incomplete`. With neither, the result is `verified`, even if advisory findings remain. These ordinary rules apply again to later fixes on the new base.

The `code-review` skill requires prior coverage of all applicable axes, the same assignment and requirements, and a nonempty fix with bounded impact. Keep the base fixed except for the single replay below. Use a fresh full review for independent judgment or a changed assignment. A required full integration review and a `state` audit always need full coverage.

- **New commits or working-tree fixes:** The exact previous snapshot must be an ancestor commit. Without a checkpoint, the skill can instead review the bounded fix diff from that commit under the same safeguards. That review covers only the diff.
- **Amended tip:** The previous and current snapshots must match distinct clean commits with the same sole parent. Each axis needs a valid checkpoint chain back to a full review, unchanged criteria (including repository instructions) and verifiable Git objects and patches. Without those, use a full review, not a fresh fix diff. A message-only amend leaves no fix to verify. The previous verdict does not carry over to the new commit.
- **Clean rebase plus fixes:** Prefer checking fixes before rebasing. Otherwise, immediately after a full review with complete criteria coverage, use its `followUpId` and the full new base and tip hashes. Both versions must be single commits on their respective bases. Git must reproduce the reviewed changes unchanged on the advanced base. Reviewers receive the complete upstream and correction diffs (together at most 16,000 bytes of text) and check interactions even across different files. A clean replay alone has no fix to verify. Use a fresh full review for conflicts, changed requirements, relevant upstream behavior changes or unclear impact. An individually resumed task cannot stand in for the original group. Missing evidence during a replay requires a fresh full review. Include unresolved findings explicitly. After this check, further fixes use the new base. Start fresh for a full review or another base change.

For an amend or rebase, the skill checks every correction against prior findings and open obligations across all applicable axes, including necessary follow-on work. For attribution only, a reviewer receives prior finding and obligation titles, paths when available and short description excerpts from other follow-ups in the same batch with the same exact predecessor, not their verdicts. Each reviewer independently checks the changes and their effects. If a failed task is retried without those peers and attribution is unclear, use a full review. An unrelated edit, even a small one, or uncertainty about attribution or impact requires full review. Eligible fix checks inherit open obligations. Include them explicitly in a fresh review.

### See progress

- **Footer.** One entry shows the running reviews (`⠋ review 1/3`), a finished background review that the agent did not collect yet (`review ready`), or the verdict counts of the latest review (`review ✗1 ?1 ⚠1 ✓2`: issues, incomplete, pass with findings, pass). The footer counts partial outcomes separately. Without the SuPi footer, Pi's status line shows the same text.
- **`/agents`.** Shows each reviewer session with its status and transcript. You can stop one reviewer there; the other tasks continue. This viewer is shared with `supi-agent`.

### What reviewers can do

Reviewers have `read`, `bash`, `grep`, `find`, `ls`, and the Code Intelligence inspection tools. They get your repository's root `CLAUDE.md` or `AGENTS.md` in full, and they read the instruction files of the directories that they review. They are told not to run tests, builds, or services, and not to change files or Git history.

Add GitHub.com issue bodies and repository files as task sources. Select specific sections when only part of a source applies. Quote the relevant rules only for sources that reviewers cannot select directly, such as issue comments or external web pages. When you already know test results, put them in the shared context with the commit that they apply to. Reviewers treat them as your claims, not as verified results.

### Review pilot

**Review pilot** is an off-by-default local measurement of your Reviews. Turn it on in [Settings](#settings) (`review.pilotEnabled`). It needs **Agent tools**, and a project value applies only in a trusted project. Turn it off to stop new measurements and feedback requests; records already saved stay in your local session files. Turning it off while a Review is running stops that Review's completion record, and its saved start stays as a missing completion in the report.

A measured Review shows its Review ID at background start and in the full report. On first complete delivery with findings that need assessment, the agent submits one `review_feedback` call across all tasks, normally before fixes. Three primary tasks and two separate second opinions with findings mean three submissions, not five. Clean, partial, uncollected and repeated reports need no submission. Reports with only previously assessed advisories also need none. The pilot counts reuse separately from new and missing assessments. With **After review** set to `ask`, the agent waits for your choice. With `report`, it records unchecked primary findings as unverified without investigating. Only the containing agent gets the feedback tool.

`review_feedback` records two independent judgments for each finding: correctness against the reviewed target (`confirmed`, `refuted`, `uncertain`, `unverified`) and current relevance to the live checkout (`relevant`, `no-longer-applicable`, `unknown`). The agent can link the same cause across tasks or complete reports in the same comparison, even if a fix has made the finding obsolete. Feedback never changes a Task Verdict, a finding or code, never forces extra verification, and never blocks edits or landing. Valid entries stay recorded when another entry is invalid; repeated identical submissions change nothing, and a later correction replaces the earlier assessment. Feedback is unavailable after the owning session or branch changes or while Agent tools or **Review pilot** are off.

In a SuPi repository checkout, run the read-only report:

```bash
node scripts/review-pilot-report.mjs --since 7d
node scripts/review-pilot-report.mjs --help
```

The report needs no **Debug** or **Local reviewer replay** setting. See [Review pilot report](../../docs/ops/review-pilot-report.md) for stored data, comparison groups, denominators, missing data, recovery, runtime and limits. It shows which confirmed causes each slot added beyond the primary team and which only that slot reported. Slot availability, user instructions, tasks and tools can differ between Reviews. These observations are not a controlled benchmark or a measure of missed defects.

## Settings

Open `/supi-settings` and select **Review**. The settings are in the `review` section of `<agent-dir>/supi/config.json` (all projects; see [global config file](../../README.md#global-config-file)) or `.pi/supi/config.json` (one project). Most project values apply only in a trusted project; see [Privacy and security](#privacy-and-security).

| Label | Key | Default | Effect |
|---|---|---|---|
| Agent tools | `agentToolEnabled` | on | Gives the agent `review_run`, and `agent_result` and `agent_cancel` to collect and stop background reviews. When off, `agent_result` and `agent_cancel` stay only if another package, such as `supi-agent`, needs them. `/agents` and `/supi-agent-cleanup` stay. |
| Reviewer model | `agentModel` | current session model | Default model for tasks without a profile override |
| Profile models | `profileModels` | `{}` | Override the primary model, thinking level or both by profile ID |
| Additional reviewers | `additionalReviewers` | `[]` | Configure numbered slots for separate background second opinions |
| Default thinking level (Additional reviewers) | `additionalReviewerThinkingLevel` | `max` | Default for slots without their own thinking level |
| Reviewer thinking level | `reviewerThinkingLevel` | `max` | Primary thinking level unless the profile overrides it |
| Recovery model | `recoveryModel` | disabled | If a primary reviewer fails before inspection without a guard interruption, a different model can inspect the frozen files once. A guard interruption without evidence never starts another inspection. With evidence, primary reviewers and guarded second opinions retry submission first with the original model, then with this model. |
| Reviewer codemode | `reviewerCodemodeEnabled` | off | Lets reviewers use Pi codemode scripts and the classifier and image models of the session |
| Reviewer web access | `reviewerWebEnabled` | off | Gives reviewers the web tools that your session has from [`supi-web`](../supi-web/README.md). Web content can explain criteria, but every finding must rest on code. |
| Bootstrap command | `bootstrapCommand` | empty | Shell command that runs once in the review copy before reviewers start, for example `pnpm install --frozen-lockfile`. When empty, a reviewer can install dependencies when needed. |
| After review | `postReviewPolicy` | `ask` | What the agent does when a review has findings: `ask`, `verify` (then ask), `verify-and-fix`, `fix`, or `report` |
| Review pilot | `pilotEnabled` | off | Measures Reviews locally and enables `review_feedback` (needs **Agent tools**). For fresh committed changes the agent launches **all** locally available, authorized slots unless you explicitly direct otherwise. Each can send private evidence to a provider and incur charges without another prompt. **Local reviewer replay** is separate. |
| Local reviewer replay | `auditEnabled` | off | Saves a private seven-day replay of every task's messages and tool output and gives the agent `review_audit` to read it (needs **Agent tools**). Review follow-ups use your session file instead. |
| Footer indicator | `footerIndicator` | on | Shows the review entry in the footer |

Changes in `/supi-settings` apply at once. Use `/reload` after editing JSON or changing model access. Thinking levels are `off`, `minimal`, `low`, `medium`, `high`, `xhigh` and `max`. Pi limits the requested level to what the selected model supports. An invalid level stops the review with an error.

Open the profile or additional reviewer subsection directly under **Review**. The first project edit copies the entire inherited profile map or reviewer list. Later global changes to that collection no longer apply.

- **Project:** For a nonempty collection, **Clear reviewer list** stores `[]` (no additional reviewers) and **Clear profile overrides** stores `{}` (use primary defaults). Neither changes global settings. Use **Inherit global list** or **Inherit global profile models** to remove a project override and follow global changes again.
- **Global:** **Reset profile models** and **Reset reviewer list** remove the corresponding global overrides. Project overrides are unchanged.

### Route reviews by profile

Set the model and thinking level independently. An omitted model inherits **Reviewer model**; `current` explicitly selects the session model. An omitted thinking level inherits **Reviewer thinking level**. A model string still works as a model-only override. For example, lower thinking for `standards` and change both settings for `states`:

```json
{
  "review": {
    "agentModel": "current",
    "profileModels": {
      "standards": { "thinkingLevel": "medium" },
      "states": { "model": "openai-codex/gpt-6.3-astra", "thinkingLevel": "high" }
    },
    "additionalReviewerThinkingLevel": "medium",
    "additionalReviewers": [
      { "model": "opencode-go/subq-savant-1.4-free", "thinkingLevel": "low", "timeoutSeconds": 600 }
    ]
  }
}
```

Use explicit `provider/model` IDs from Pi's enabled models. An unavailable selected model stops the call before any reviewer starts. A follow-up uses the current mapping for its saved profile, so a new provider can receive the previous conversation. Inline primary tasks use the primary defaults.

### Additional reviewers

Choose **Add reviewer** for each second opinion. You can add as many slots as you need. Each slot has its own model, optional thinking level and timeout. Slot numbers start at 1. Disabling slot 2 keeps slot 3 at 3; only trailing disabled slots are removed. A slot without a thinking override uses `review.additionalReviewerThinkingLevel` (default `max`), independent of the primary and its profile.

In TUI or RPC you can request a standalone second opinion by slot number even with **Review pilot** off. With the pilot on, the agent includes all locally available, authorized slots in the same call as each fresh background review of committed changes unless you explicitly limit or skip extras. Even a small change can trigger every slot. Repeated reviews and retries can add billed calls.

The tool checks all selected slots before starting the primary review. After it records the primary start, it tries to start the extras in parallel. The call returns after the start attempts, not after the reviews finish. If a slot fails to start or you cancel the launch, the agent can still collect each review that started. It can retry a failed slot without repeating the primary review.

**Available locally** means the settings are valid and Pi can resolve the model. Each launch repeats these checks. They do not confirm provider health or model availability on the provider's end. **This includes private repositories:** configured providers can receive evidence without another prompt. Enable only providers you authorize and check their terms and prices. To prevent extra calls, leave the list empty or tell the agent not to use it.

Each slot runs a separate background review of the same exact commits. SuPi asks every second opinion to check correctness, requirements and maintainability, then submit once it has assessed the material risks and requirements. The agent supplies the same change-specific instructions and optional sources to all paired slots, without a profile. The primary tasks stay unchanged. Working-tree changes, follow-ups and fix checks cannot be paired. The agent presents the primary result without waiting for extras. It verifies each extra finding against the frozen change, then checks whether it still applies. Your instructions and **After review** govern edits. A duplicate or an already fixed issue needs no second fix. Extras never change the primary verdict.

Extra sessions have no follow-up checkpoint, codemode or web tools. They retry submission only if the submission guard intervenes. You can [resume an interrupted second opinion](#resume-an-interrupted-review). Their timeout is 1–3600 seconds (default 600), excluding workspace preparation. At 80% of that time, SuPi tries once to remind the reviewer to submit what it has found. The reminder can only arrive after the current turn and its tools finish and does not extend the deadline. Normal Bash and bootstrap permissions still apply.

**Submission guard (all reviewers).** If a model streams non-whitespace text or starts a second submission after starting `submit_review` in the same response, SuPi interrupts that response. With retained target evidence, it asks the same model to submit or decline without further inspection. If that fails, a different configured **Recovery model** can try once. These attempts can cost extra, share the original deadline and require no action from the parent. Cancellation and timeout stop recovery. The report identifies the guard trigger and recovery attempts separately from the original reviewer.

Check the full report for any gaps the reviewer describes in its summary. A passing verdict in the overview does not mean the reviewer inspected every change.

## Context cost

The tool declarations are in every request. Project profiles add only their IDs and descriptions, not their rules. Each review also runs reviewer sessions with their own context. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~2,600 tokens for `review_run`, `agent_result`, and `agent_cancel`. `review_run` is ~2,400 of them. `agent_result` and `agent_cancel` (~200) count once when you also install `supi-agent`. |
| Opt-in | ~450 tokens for `review_feedback` with **Review pilot**, plus ~200 for slot guidance with one configured reviewer (more for each additional slot); ~350 tokens for `review_audit`, after you turn on **Local reviewer replay** |
| When used | A review adds an overview plus the details the agent reads; a background review also adds a short handle and completion notice. |
| Outside your conversation | Each task runs one session with its selected model (profile override or **Reviewer model**). Each second opinion adds a session with its own model; verifying the findings also takes requests in your conversation. Sessions start at thinking level `max` by default. A reviewer makes many requests while it inspects code, so one review can cost much more than the conversation turn that started it. A Review Follow-up or Fix Verification runs a new reviewer session with the saved conversation as context, so it can cost as much as another review. A primary reviewer or a guarded second opinion can retry submission up to twice, including once with the recovery model. Only an unguarded early primary failure can start one new inspection with the recovery model and retry submission once. A new inspection can cost as much as another review. |

Reading only selected findings can save context. Reading the whole report adds the overview and extra tool calls, so the total cost can exceed that of an inline report.

To reduce the cost, select smaller models for the default and profile overrides, disable unused slots, lower the relevant thinking levels, or use fewer tasks per review.

## Requirements and limits

- The directory must be a Git repository with a `HEAD` commit. A committed `change` review cannot end at the root commit; a `state` review can.
- A review has 1 to 4 tasks. Task instructions and the shared context can each have up to 16,000 characters.
- Each review creates a temporary Git worktree and removes it when the review ends. The worktree uses disk space for one checkout of the repository.
- A root `CLAUDE.md` or `AGENTS.md` larger than 100,000 bytes stops the review before it starts. Other instruction file names come from the Code Intelligence setting `instructionFileNames`; a project value of this setting applies only in trusted projects.
- There is no limit on concurrent reviews. Each has its own worktree and up to four reviewer sessions.
- Saved reviewer conversations are stored in your session file, so the file becomes larger. A conversation off the active branch, or with missing or damaged saved data, cannot continue; SuPi does not start a fresh reviewer in its place.

## Privacy and security

- **Review reports.** SuPi writes each full report, even a short or partial one, to a temporary file readable only by your user. It can contain private code and paths. This happens even with **Local reviewer replay** off. SuPi leaves the file until your operating system clears it.

- **Issue criteria.** SuPi uses `gh api` with the caller’s GitHub credentials, even with **Reviewer web access** off. Selected text, including private issue content, goes to each assigned reviewer’s provider and can reach recovery providers, saved conversations and local replays. A follow-up can send earlier text again along with the latest selection.
- Reviewers send repository content to the reviewer model's provider and, on retry, to the configured recovery model's provider. This includes evidence from guarded second opinions. Guarded recovery can only submit or decline. Only a fresh inspection after an early primary failure can give the recovery model inspection tools such as `bash`.
- The review rules forbid changes, but the review copy is not a sandbox: reviewers have `bash` in it.
- In a project that you have not trusted, its `.pi/supi/config.json` cannot set profile models, additional reviewers, the bootstrap command, reviewer codemode, reviewer web access, models, thinking levels, **After review**, or **Review pilot**; your global values apply instead, and Pi warns you once per session, together with ignored settings of other SuPi packages. Only **Local reviewer replay** and **Footer indicator** apply from any project; for **Agent tools**, an untrusted project can only turn it off. Pi asks about trust only when a project has resources such as `.pi/settings.json`; for a project without them, run `/trust` in interactive Pi to apply its review settings. A one-time `--approve` does not apply them.
- With **Reviewer codemode**, auxiliary model calls can send repository content to other providers and cost money. With **Reviewer web access**, search queries and URLs go to external services.
- **Interrupted reviews.** SuPi saves resumable inspection history separately in private tool-result details, with the same retention and sensitive content as saved reviewer conversations. The resume ID contains no transcript. A primary review sends that history to the currently configured reviewer model, which may use a different provider. A second opinion sends it to the original model even if you changed or removed its slot. If that model or thinking level is unavailable, the resume fails.
- **Saved reviewer conversations.** Each successfully completed primary task stores its reviewer conversation in private tool-result details in your Pi session file for Review follow-ups. The details are not part of the model-facing result, but the session file, copies and exports include them, follow your session's retention, and can contain repository source text, tool output and thinking content when the provider returns it. SuPi does not expire them separately. Continuing a reviewer sends that saved history to the reviewer model's provider again, under the current reviewer settings and project trust; an untrusted project or a missing or no longer admitted required profile fails instead of falling back. A saved conversation does not restore old tool access.
- **Local reviewer replay** saves reviewer messages, tool calls, and tool output under `~/.pi/agent/supi-review/audits/`, readable only by your user. Each replay is deleted after seven days. It is separate from saved reviewer conversations and omits thinking blocks and thought signatures.
- **Review pilot** appends compact entries to your local Pi session files: Review, session and task IDs, selected slots, comparison links, commit IDs, diff hashes, delivery, reviewer and assessing model IDs, thinking levels, status, verdict and Criteria Coverage values, timings (including second-opinion time limits and time left at reminder delivery), whether a second opinion's summary is a single character, change size, finding counts and metadata, recovery attempts, and the enumerated Finding Assessments. Project grouping uses an opaque key, not a path. It stores no finding text, source code, prompts, tool arguments or transcripts, and the report prints aggregates only. It needs no **Local reviewer replay** or **Debug** setting and runs locally. The reviews themselves send evidence to the selected providers.

## Troubleshooting

- **Diagnose slow or empty OpenCode Go reviewer responses.** Enable SuPi Debug and start Pi with `SUPI_REVIEW_PROVIDER_TRACE=1 pi`. Run a normal review and query Debug with source `supi-review` and category `review-provider`. Only OpenCode Go reviewers using OpenAI Responses or Chat Completions emit summaries. Group by `runKey` and order by request number. Registered runs also include task and batch IDs. Compare the requested effort and output limit, HTTP and stream timings (milliseconds from request preparation), provider finish and Pi stop reason. Missing fields mean unobserved, not zero. Unknown status and effort strings appear as `other`. Timings include client and network delays, not just model work.
  For a stalled `submit_review`, compare `firstSubmissionMs` (first named stream event), `submissionCalls` (calls in Pi's message) and `textAfterSubmissionChars` (text following the first call). Large amounts of trailing text can indicate a loop, not a confirmed submission. Match `review-submission` by `runKey` for the whole run: `executions` counts entries into the tool, including rejected attempts; `terminal` reports the final choice. The outcome distinguishes timeout from cancellation. A cancellation signal does not identify who sent it. Recovery attempts include their kind and outcome, not the model's explanation.
  With the same opt-in, `review-submission-guard` covers all providers. It counts streamed text and visible thinking characters after the tool name is known and measures the time since the last observed provider event, when available. `abort_requested` means the guard requested an interruption; `observed` does not. Thinking and silence alone never trigger it. The guard works even with tracing and Debug off.
  The trace excludes prompts, arguments, headers and response bodies. It uses Debug's bounded buffer and persists in the session only at `debug.persistLevel: "debug"`. Restart without the variable to stop capture.

- **A reviewer fails with `ModelDeprecated`, model not found or access denied.** Check the configured model ID and your provider access. Replace a retired model with a supported one and run the review again. The report gives fixed advice for recognized errors without copying the provider’s message.
- **Old review worktrees stay after a crash.** After the Pi session that started the review has ended, run `/supi-agent-cleanup`. It removes SuPi review and agent worktrees whose owner process has exited and leaves those of running sessions alone. It replaces `/supi-review-cleanup`.
- **Reviewers search for missing dependencies.** Set **Bootstrap command** to your install command.
- **A branch review shows unrelated reversed changes.** The start point is the tip of the base branch; use the merge base.
- **The report file is missing.** If the write failed, check the inline report. If the OS cleared the file, collect the background result again with `agent_result` while the batch is live. Otherwise expand the saved tool result in Pi and give the agent the missing details. Run the review again only if you cannot recover them.
- **A Review Follow-up is rejected.** Collect a completed background Review with `agent_result` first, stay on the session branch where the earlier task was saved, and keep the original scope, shared context and change base. For an advanced base, check the [Fix Verification](#fix-verification) conditions or start fresh. A completed task without a conversation reference cannot continue because its Reviewer Session captured no usable context; start a fresh review.
