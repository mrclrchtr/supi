---
name: commit
description: "Create a Git commit for the current task. Use when the user asks to commit changes."
compatibility: Requires Git, a POSIX shell, awk and mktemp.
---

# Commit

Reuse established task context, repository conventions, and checks for unchanged content. Refresh Git state, but investigate only missing facts. Work directly, without sub-agents.

1. **Inspect.** From the target working tree, run `sh "<skill-directory>/scripts/inspect.sh"`, resolving the path relative to this skill. Use its report instead of separate state, history, and hook probes. It reports facts, not whether the candidate or hook setup is correct.

   Compare reported hooks with repository expectations. Investigate only missing or ambiguous registration; follow installation guidance only when expected hooks are confirmed absent. Stop if inspection fails or hook state remains uncertain. Registration does not prove execution.

2. **Stage.** Stage only the complete, coherent task change. Preserve unrelated work; ask before altering unrelated staged changes, and never include them in the candidate. When unstaged line counts exceed the task's edits in a file, stage only task hunks. Ask if scope or grouping is unclear. If nothing suitable remains, report it and stop.

3. **Audit.** After staging, run `git diff --cached --numstat --summary` from the repository root. Account for every staged path, addition and deletion count, rename and mode change. Stop on unresolved conflicts.

   - Skip rereading your own edits from this session when you still know their contents and the staged scope and counts match. Counts are a heuristic: an unrelated edit can leave them unchanged.
   - Reuse an earlier inspection in this session when the paths, modes and full object IDs on both sides match (`git diff --cached --raw --no-abbrev`). Inspect only subsequent changes if you can isolate them.
   - Read the full staged diff for anything unexpected or uncertain, including gaps after context loss: `git diff --cached -- <paths>`. Check the staged version, not the working copy.

   For a large patch, run `sh "<skill-directory>/scripts/audit.sh"` for page 1, then `sh "<skill-directory>/scripts/audit.sh" <page> <patch-id>` through the last page. Read one page directly at a time, in order. Restart if the patch changes.

   Only output you actually see counts as read. For filtered or clipped results, including cut lines, read the missing content from saved output or retrieve the same patch in smaller sections before continuing. Page counts and hashes alone show no coverage. Stop before committing if any required content remains unseen.

   Run `git diff --cached --check`. Check all staged paths for local secret files and all staged changes for credentials, including skipped edits. Use the project's secret scanner when available. Stop and ask on suspicion without exposing values. Honor required validation, reusing results for unchanged content.

4. **Message.** Follow recent repository style and explicit requirements. Use a concise subject; add a body only for useful rationale, constraints, or follow-ups. Include existing issue references, never invented ones.

5. **Commit.** Use `git commit -F -` with a quoted heredoc and normal hooks enabled. Use the appropriate continuation for an active Git operation. When splitting work into several commits, commit and verify each before staging the next. Default to a new commit; amend only for a verified local follow-up to `HEAD`, asking if an intended amend is uncertain.

   Fix and retry only obvious mechanical failures within the task, re-auditing any changed candidate. Otherwise stop and report the failure.

6. **Verify.** Check the resulting hash, subject, stat, and status. Compare any hook-introduced changes against the audited candidate: autofixes can stage previously unstaged work. Report the commit, checks/hooks actually observed and their results, and remaining changes or blockers. Keep the report concise.
