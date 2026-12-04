---
status: accepted
---

# Give the Plan Critic the conversation

A Plan Critic that received only the Plan Author's last answer lacked what the plan rests on. In real Plan Critiques it had to search for the issue the user named, could not read the user's answer "B" without the question before it, and did not know decisions the user had given the Plan Author through its forms. A Plan Critique therefore also hands over the conversation before the plan: the user's messages, the Plan Author's text, the Plan Author's `ask_user` forms with the user's answers, and Pi's summaries of compacted or abandoned history. The conversation is background: what the user asked for and decided applies, and what the Plan Author stated is a claim to check. A continued Plan Critic receives only the conversation since its last check, without the framed critique it wrote itself. This replaces the rejected option "Pass the messages between two Plan Critiques to the Plan Critic" of [ADR 0016](0016-continue-the-plan-critic-on-a-revised-plan.md).

## Considered Options

- **The user's messages only:** rejected. Short answers such as "B" or "yes" need the Plan Author's question before them.
- **The whole conversation, including tool calls and results:** rejected. Tool results are most of a session (up to 146,000 characters before the first Plan Critique in the sessions measured, against at most 15,000 for the selected parts), and they are the Plan Author's evidence; the Plan Critic gathers its own.
- **Leave earlier framed critiques out for a new Plan Critic:** rejected. They are part of what the user and the Plan Author decided; a new Plan Critic sees them like any other message.
- **Cap the conversation's length:** rejected for now. Pi's compaction already bounds the context the conversation comes from.

## Consequences

- The conversation follows Pi's compaction-aware context of the active branch, so a compaction summary replaces older messages, as it does for the Plan Author.
- When compaction removed a continued Plan Critic's checkpoint from that context, the Plan Critic receives the whole remaining context, starting with Pi's summary.
- Thinking, tool calls other than `ask_user`, and their results never reach the Plan Critic.
- A Plan Critic on another model sends the conversation, not only the plan, to that model's provider.
