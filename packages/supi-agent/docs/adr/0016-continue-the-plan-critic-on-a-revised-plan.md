---
status: accepted
---

# Continue the Plan Critic on a revised plan

A new Plan Critic for every Plan Critique ([#652](https://github.com/mrclrchtr/supi/issues/652)) does not know the user's answers from the previous run and may ask them again. A Plan Critique therefore continues the Plan Critic of the latest Plan Critic Checkpoint on the active branch and sends it the revised plan ([#659](https://github.com/mrclrchtr/supi/issues/659)) and, since [ADR 0017](0017-give-the-plan-critic-the-conversation.md), the conversation since its last check. `/supi-plan-critique fresh` starts a new Plan Critic and a new chain.

A delivered critique saves its checkpoint as a custom entry (`pi.appendEntry`) directly before the framed message. The entry stores only the child entries the run added to the conversation it continued, as Delegation Checkpoints do ([ADR 0011](0011-store-delegation-checkpoints-with-parent-results.md)). It stays outside the Plan Author's context, follows branches, forks, and clones, and shares the parent session's retention.

## Considered Options

- **Continue only when the revised plan directly follows the closing message:** rejected. The user often discusses the plan with the Plan Author before the next check; any message in between would have started a new Plan Critic.
- **Pass the messages between two Plan Critiques to the Plan Critic:** first rejected because the Plan Critic checks the plan, not the discussion that produced it; adopted by [ADR 0017](0017-give-the-plan-critic-the-conversation.md), because that discussion holds the user's decisions.
- **Start fresh every time and pass the earlier decisions as text:** rejected. Research on repeated LLM reviews found that a second review with the earlier questions and answers beats a fresh second review, while both add false positives over a single review ("More Rounds, More Noise", [arXiv:2603.16244](https://arxiv.org/html/2603.16244v1), hypothesis H4). Keeping the conversation also spares the earlier verification.
- **Keep the conversation in the process only:** rejected. It would be lost on reload and could not follow the session's branches.
- **Store checkpoints in tool results like Delegation Checkpoints:** not possible. The command has no tool call; a custom entry is Pi's mechanism for durable data outside the model context.

## Consequences

- Every Plan Critique sends the plan text and the questions of an `ask_user` form that the user canceled to start the Plan Critique. Dropping those questions, as first decided here, assumed that the plan names its open questions in its text; in a real Plan Critique the text only announced "four decisions", and the Plan Critic had to guess them.
- The prompt for a continued Plan Critic holds the revised plan, the questions of a canceled form, and the conversation since its last check. The fixed system prompt has no extra rules for a revision; the Plan Critic knows its earlier check and the user's answers from its own conversation.
- Only a sent critique saves a checkpoint. A failure, a cancellation, a dismissed form, or a critique put into the editor saves none, so the next Plan Critique continues the checkpoint before it.
- An unusable checkpoint (unsupported version, broken chain, invalid entries) starts a new Plan Critic with a notice instead of blocking the command.
- Each run uses the current Plan Critique settings; saved messages are context, not authority.
- Session files grow by the Plan Critic's conversation, including tool results, and exports and copies contain it.
- Plan Critic Checkpoints are not Delegation Conversations: `agent_list` does not list them and `agent_run` cannot continue them.
- A continued Plan Critic can anchor on its first assessment. `fresh` is the user's way out.
