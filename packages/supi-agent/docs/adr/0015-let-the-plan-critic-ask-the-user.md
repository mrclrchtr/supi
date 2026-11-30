---
status: accepted
---

# Let the Plan Critic ask the user itself

A Plan Critique ([#652](https://github.com/mrclrchtr/supi/issues/652)) checks a plan whose open questions, trade-offs, and unverified claims belong to the user. The Plan Critic therefore receives an `ask_user` tool that opens the shared Ask User form in the containing session. The tool has the parent tool's name and parameter schema and uses only `@mrclrchtr/supi-ask-user/api`. It is a package-owned custom tool of the Plan Critique, not an Agent Capability, so Agent Profiles cannot name it ([ADR 0002](0002-use-a-fixed-child-capability-set.md) stays unchanged).

The Plan Critic holds the evidence and the uncertainty first-hand, so it asks while it checks. The user's decisions are fixed before the Plan Author can frame them.

## Considered Options

- **A form built by the extension from a structured result:** rejected. It needs a result schema, a submission check, and a recovery path, and the user would answer only after the Plan Critic has finished, so it could not follow up on an answer.
- **The Plan Author asks after receiving the critique:** rejected. The Plan Author would filter which decisions about its own plan reach the user.

## Consequences

- The Plan Critic is the first child session in SuPi that opens UI in the containing session. Reviewer Sessions and Delegation Tasks never ask.
- Agent Runs bind their extensions in print mode, so the tool ignores its own context and opens the form with the UI of the command handler, captured in a closure. This works because Agent Runs share the process; it needs no file or IPC channel.
- Answered questions return the user's decisions; unanswered questions return as undecided (`answered: false` under `needs_discussion`), and the run continues. The fixed frame makes reported decisions binding for the Plan Author and returns undecided questions to the user.
- Dismissing the form ends the whole Plan Critique as canceled, and nothing is sent. Because stopping the run is asynchronous, the child can still start one empty, aborted turn.
- The tool is `model-only`, so codemode scripts cannot open forms.
- `supi-agent` bundles `supi-ask-user` as an API-only dependency and does not forward its extension; installing `supi-agent` adds no `ask_user` tool to the parent session.
- Whether the Plan Critic reports the user's decisions faithfully rests on its prompt. If that proves unreliable, appending the raw answers to the closing message is the smallest fix.
