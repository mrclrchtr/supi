---
name: implement-spec
description: "Implement the result of /to-spec and /to-tickets in code."
disable-model-invocation: true
---

You have been provided a spec. This spec should have tickets associated with it, describing how to implement the spec.

The issue tracker should have been provided to you. If not, tell the user to run `/setup-matt-pocock-skills`.

The goal is the entire spec implemented on a single **integration branch**, with every ticket resolved the way the issue tracker closes work.

The tickets are not a list of steps. They are a **task graph** with blocking relationships between them. This means there is always a **frontier** of tickets which are ready to be grabbed.

Delegate all hands-on work, including debugging, to subagents, each started with a fresh context window.

Communication to and from subagents should be sparse. Communicate primarily through **context pointers**: to the spec, tickets, research notes, and previous commits. Don't duplicate information already available via pointers.

Before dispatching, follow the links in the repository's agent instructions and contribution guide to resolve these questions once for the run:

- which checkout each delegated package needs and who owns any required services;
- who integrates and lands changes, and how;
- which decisions require confirmation;
- who runs final verification and how work is closed.

Apply the resolved workflow throughout the run, including fixes and cleanup. Give implementers and mergers the relevant guide paths or links. Use the defaults below only where the repository gives no guidance.

Reuse decisions from the spec and earlier answers. By default, use `ask_user` only when an unresolved decision blocks safe progress.

Run **implementer subagents** with `agent_run`, in the background where possible. Ask each implementer to run only the smallest checks needed for its changes. Coordinate checks across agents to avoid duplicate runs.

## Steps

1. Read the spec and tickets. Keep coupled changes (e.g. a contract, its callers and tests) in one **package** across layers. Split a ticket only into independently reviewable concerns. Preserve blocking edges in the task graph and dispatch independent ready packages in parallel.

2. (optional) Use an **exploration subagent** to conduct any exploration required by the tickets - relevant codebase files or external documentation. Ensure the exploration subagent can save files - it should save its markdown notes in a directory outside the repo, accessible by all future subagents. This lets **implementer subagents** focus on implementation rather than exploration.

3. Create the integration branch or confirm that the intended branch already exists. Record the base commit before any spec work, including work already on the branch. If the issue tracker closes work through PRs, or the user asks for one, open a draft PR after the first integration in step 5 (a branch with no commits ahead of main can't open one), marked as closing the spec and tickets.

4. Use a fresh **implementer subagent** for each ticket or package in the checkout selected for its work. By default, use a new worktree (`new.worktree`) based on the integration branch. Each implementer subagent:
   - uses `read` to load the `tdd` skill's `SKILL.md` and follows it to build the ticket or package;
   - raises unresolved decisions as soon as they block safe progress;
   - hands back a commit or accessible artifact pointer, each check with the revision it ran against and its outcome, deviations or assumptions, and unresolved decisions. Keep detailed logs available by reference; omit repeated setup and history.

5. Integrate completed work using the integration method identified before dispatch. By default, use a **merger subagent** to merge the implementer's branch into the integration branch.

6. Once all packages of a ticket are integrated, use `read` to load the `code-review` skill's `SKILL.md` and follow it from the integration commit before the ticket's first change. Group related fixes in one fresh implementer assignment. Resolve findings before releasing dependent tickets; keep independent work moving. For each repeat review, give `code-review` the last review record for that scope and only the new evidence (fix commits, changed dependencies, conflicts and check results). Honor every repository-required review.

7. Once all tickets are complete, use `read` to load the `code-review` skill's `SKILL.md` and run a **full integration review** from the base recorded in step 3, including interactions across tickets. Ticket reviews never replace it. Fix all issues raised by the code review in a single fresh **implementer subagent**. After the last fix, run only the required checks not covered by landing. If you own landing, follow the repository's landing procedure and confirm it succeeded. Otherwise, hand off any pending checks to their owner. By default, run broader checks yourself, one machine-wide check at a time.

8. If a draft PR exists, rewrite its body (keeping the closing references), comment the code review's reports on it and mark it ready for review. Otherwise, resolve each ticket the way the issue tracker closes work, and report the integration branch.

9. Clean up only worktrees created for this run, following the repository's cleanup rules.
