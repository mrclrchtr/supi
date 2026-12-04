---
status: accepted
---

# Keep instruction files from the Plan Critic

The Plan Critic loaded the global and project `AGENTS.md`/`CLAUDE.md` files into its system prompt, as an Agent Profile with both Agent Instruction Scopes does. Those files address the Plan Author: they told the Plan Critic to explain its findings in a message before asking, although the user sees only its `ask_user` forms, and to run commands that change the working directory, against its own "Change nothing". They were also half of its fixed request prefix (about 20,000 of 42,000 characters in this repository). A Plan Critique should behave the same wherever it runs, steered only by its fixed prompt and its settings. The Plan Critic's policy therefore selects no Agent Instruction Scope.

The fixed prompt and the frame around the closing message shrink for the same reason: they name the role, forbid changes, and fix what the closing message must report so that the frame can bind the user's decisions. What to check and how is left to the model, because plans vary too much for fixed review rules.

## Considered Options

- **Keep loading the files:** rejected. Their rules for an implementing agent conflict with the Plan Critic's situation, and every project steers the Plan Critic differently.
- **Name the files' paths in the first message as the standard the plan must meet:** rejected for now. It keeps the standard at low cost, but the Plan Critic would not read the files reliably, and the plan was already written under them.
- **Pass the files' content as data in the first message:** rejected. It keeps the size and most of the influence.

## Consequences

- The Plan Critic knows project conventions only when it reads an instruction file in the repository itself. It never sees the global file.
- The setting `plan-critique.skills` is the deliberate way to give the Plan Critic project standards.
- Nothing sets the Plan Critic's language from outside; the fixed prompt asks for the language of the plan in its forms and its closing message.
- The frame no longer asks the Plan Author to name unverified points as open risks, and a plan that holds is presented again without a forced revision.
