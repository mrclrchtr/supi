---
status: accepted
---

# Allow an Ambient Capability Policy

An Agent Profile may set `"tools": "ambient"` instead of a tool list. Its Agent Runs then load the extensions, tools, and skills that Pi's normal discovery finds for the run's working directory: the same global and trusted-project sources and settings as the containing session, but as new instances in the child. Some tasks need the parent's full tooling (project skills, browser or other extension tools), and the fixed Agent Capability Set cannot name tools it does not know. For these profiles, this decision replaces [ADR 0002](0002-use-a-fixed-child-capability-set.md); all other profiles keep the fixed set.

The policy excludes everything the user triggers or answers: prompt templates, commands, themes, keybindings, and `ask_user`. It also excludes `agent_run`, `agent_result`, `agent_cancel`, and `agent_list` to prevent recursion. Other tools that start their own children, such as `review_run` and `consulting_run`, stay available. The prompt and instruction policies stay separate ([ADR 0003](0003-separate-agent-prompt-and-instruction-policies.md)), so `APPEND_SYSTEM.md` remains excluded. The package ships the profile `full` with the prompt `supi:full`, the instruction scopes of `general`, and no model. It is disabled by default.

## Considered Options

- **Grow the fixed Agent Capability Set:** rejected. Every extension tool would need explicit support in this package, and project-specific tools could never be listed.
- **Mirror the parent's live tool list at start:** rejected. A child cannot reuse the parent's extension instances, and runtime tool toggles are not part of any profile policy. Discovery follows the same settings, so setting-gated tools match anyway.
- **Use the parent's complete prompt, including `APPEND_SYSTEM.md`:** rejected. A package prompt keeps prompt ownership with the profile; Pi still appends context files and the skill list.
- **Filter extension hooks with a denylist:** rejected. A denylist cannot be complete and would hide the policy's actual meaning.

## Consequences

- A profile with this policy is always a Mutation-Capable Profile, because its tools are unknown before discovery.
- Extension hooks and side effects run in the child without UI and without filtering. This is the risk ADR 0002 avoided, now accepted for opt-in profiles.
- The full interactive Code Intelligence extension loads in these children instead of the headless profile, so each run starts its own language servers.
- Pi shares an extension's modules between the child and the containing session, so module-level state is shared too. A child that resets such state on `session_start` or `session_shutdown` changes the parent; this first broke `agent_list` (the child cleared supi-agent's Profile Catalogue) and emptied the Debug event buffer. SuPi extensions without value for a delegated agent therefore skip themselves in the child (`isAgentRunChild()` in `supi-core/session`): supi-agent, supi-ask-user, supi-debug, supi-extras, supi-insights, supi-prompt-improver, supi-prompt-suggestions, and supi-settings. Footer entries register only in interactive modes, so the remaining extensions leave the parent's footer alone. Other extensions with module-level state remain a documented risk.
- Some extensions activate a tool only after asynchronous startup work, such as Consulting's availability check. They report that work (`reportStartupWork()` in `supi-core/session`), and the child waits for it, at most 15 seconds, before its first prompt, so a short run gets the same tools as the session.
