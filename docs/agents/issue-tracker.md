# Issue tracker: GitHub

Issues and PRDs for this repo live as GitHub issues. Use the `gh` CLI except for [publishing approved sub-issues in a batch](#publish-approved-sub-issues-in-a-batch).

## Conventions

- **Create an issue**: `gh issue create --title "..." --body-file - <<'EOF'`, with the body on the following lines and a closing `EOF` line. Pass every multi-line or Markdown text through `--body-file -` and a quoted heredoc: agent shell tools on macOS run `/bin/bash` 3.2, which fails on an apostrophe in a heredoc inside `--body "$(cat <<'EOF' … )"`.
- **Read an issue**: `gh issue view <number> --json number,title,state,body,labels,comments --jq '.number, .title, .state, .labels[].name, .body, (.comments[] | .author.login, .body)'`. Print fields separately so long-line limits do not hide comments. Without a TTY, `--comments` prints only the comments, and nothing for an issue without comments.
- **List issues**: `gh issue list --state open --json number,title,labels --jq '.[] | [.number, .title, (.labels | map(.name) | join(", "))] | @tsv'` with appropriate `--label` and `--state` filters. Read individual issues for bodies and comments.
- **Before claiming**: `gh api repos/<owner>/<repo>/issues/<n> --jq '{labels: [.labels[].name], openBlockers: .issue_dependencies_summary.blocked_by}'`. Stop if either result is unknown, `claimed` is present or `openBlockers` is not `0`.
- **Claim an issue**: `gh issue edit <n> --add-label claimed --add-assignee @me`.
- **Comment on an issue**: `gh issue comment <number> --body-file - <<'EOF'`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --comment "..."` for a one-line comment; `gh issue close` has no `--body-file`, so post a longer comment with `gh issue comment` first.
- **Link a sub-issue**: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>`
- **Add a blocking edge**: Use native dependencies even across repositories. For multi-level planning, see [Inspect a blocker chain](https://github.com/mrclrchtr/devkit/blob/main/docs/reference/github.md#inspect-a-blocker-chain). `gh api --method POST repos/<owner>/<repo>/issues/<blocked>/dependencies/blocked_by -F issue_id=<blocker-db-id>`.

Both `gh api --method POST` calls take the issue's numeric **database id** (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`), not the `#number` or `node_id`.

Infer the repo from `git remote -v` — `gh` does this automatically when run inside a clone.

## Priority and effort

Use the native GitHub issue fields `Priority` and `Effort`, not labels or GitHub Projects fields. Map P1 to High, P2 to Medium and P3 to Low. Reserve Urgent for explicit requests.

1. Replace the example issue number. Read the available fields, options, permissions and current values.

```bash
gh api graphql -F owner='{owner}' -F name='{repo}' -F number=910 -f query='
  query($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      issueFields(first: 50) {
        nodes { ... on IssueFieldSingleSelect { id name options { id name } } }
      }
      issue(number: $number) {
        id viewerCanSetFields
        issueFieldValues(first: 50) {
          nodes {
            ... on IssueFieldSingleSelectValue {
              field { ... on IssueFieldSingleSelect { name } }
              value optionId
            }
          }
        }
      }
    }
  }'
```

2. If `viewerCanSetFields` is true, use the returned issue, field and option node IDs. Change only the requested field. Skip matching values. If the field or option is unavailable, report it rather than creating a label.

```bash
gh api graphql -f issue="$issue_id" -f field="$field_id" -f option="$option_id" -f query='
  mutation($issue: ID!, $field: ID!, $option: ID!) {
    setIssueFieldValue(input: {
      issueId: $issue
      issueFields: [{ fieldId: $field, singleSelectOptionId: $option }]
    }) { issue { number } }
  }'
```

3. Repeat the read and verify the selected option on each target issue before reporting success.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues, using the `gh pr` equivalents:

- **Read a PR**: `gh pr view <number> --comments` and `gh pr diff <number>` for the diff.
- **List external PRs for triage**: `gh pr list --state open --json number,title,body,labels,author,authorAssociation,comments` then keep only `authorAssociation` of `CONTRIBUTOR`, `FIRST_TIME_CONTRIBUTOR`, or `NONE` (drop `OWNER`/`MEMBER`/`COLLABORATOR`).
- **Comment / label / close**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either — resolve with `gh pr view 42` and fall back to `gh issue view 42`.

## Merging an external PR

A contributor PR lands through GitHub's **Rebase and merge**, the only merge method the repo allows, so GitHub marks it merged and credits the author. `devkit land` serves our own branches; it updates only local `main` and leaves the PR open.

1. Check out the PR head on a temporary branch from `origin/main`: `git fetch origin pull/<n>/head:pr-<n>`, then `git switch -c pr-<n>-fix origin/main` and `git cherry-pick pr-<n>`. Local `main` usually holds unpushed commits, which must stay out of the fork.
2. Adjust the commit (code, Conventional Commit type, message) with `git commit --amend`, which keeps the author and sign-off. Run the checks the change needs.
3. Push to the PR head when `gh pr view <n> --json maintainerCanModify` is `true`: `git push --force-with-lease=<head-branch>:<old-head-sha> git@github.com:<owner>/<fork>.git HEAD:refs/heads/<head-branch>`. Read `<owner>/<fork>`, `<head-branch>`, and `<old-head-sha>` from `gh pr view <n> --json headRepository,headRefName,headRefOid`. Use the SSH URL; HTTPS has no credentials here.
4. Comment on the PR with thanks and the adjustments made, then delete the temporary branches.
5. The maintainer merges in the GitHub UI. Afterwards, local `main` must take `origin/main` with `git pull --rebase` before its next push.

## Closing work

Work lands on `main` without a pull request; see "Development model" in the root `CLAUDE.md`.

- Earlier commits of a ticket use a `Refs #<n>` footer. The last commit uses `Closes #<n>` instead.
- Close the issue by hand with `gh issue close` once its work has landed on local `main`. Do not wait for the push: the maintainer pushes `main` in batches. Before closing each issue, comment on what changed and its impact. Name the landed commits by subject and say that they are not pushed yet.
- Check which open issues the landed work blocked. Get the maintainer's approval before posting updates there.
- Close a parent spec by hand once its last ticket is closed.

Name a commit that is not pushed yet by its subject, not by its hash: a rebase before landing or pushing can change the hash. Use hashes once the commit is on `origin/main`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

### Publish approved sub-issues in a batch

For multiple approved sub-issues under one existing parent, get the batch format with `pnpm exec devkit github issues publish --schema`. Run `pnpm exec devkit github issues publish batch.json --dry-run` and verify the repository, parent and dependencies before publishing without `--dry-run`.

After a partial failure, keep the batch and state files. Follow the [recovery instructions](https://github.com/mrclrchtr/devkit/blob/main/docs/reference/github.md#devkit-github-issues-publish) before using `--resume`.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. `gh issue create --label wayfinder:map`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see Conventions). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: GitHub's **native issue dependencies** — the canonical, UI-visible representation. See **Add a blocking edge** and **Before claiming** in Conventions. Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Frontier query**: list the map's open children (`gh issue list --state open`, scoped to the map's sub-issues / task list), drop any with an open blocker or an assignee; first in map order wins.
- **Claim**: check for open blockers as above, even for a named ticket. For Wayfinder, assignment alone claims the ticket: `gh issue edit <n> --add-assignee @me` — the session's first write.
- **Resolve**: `gh issue comment <n> --body "<answer>"`, then `gh issue close <n>`, then append a context pointer (gist + link) to the map's Decisions-so-far.
