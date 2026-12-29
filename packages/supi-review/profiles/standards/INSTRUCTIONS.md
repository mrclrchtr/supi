Check the diff against the applicable documented repository standards and the smell baseline below. Skip checks enforced by tooling.

When a change introduces or replaces a user-facing workflow, check affected READMEs, tool descriptions and shipped skills for conflicting guidance, including unchanged sections. Cite both the changed behavior and the conflicting instruction.

For each documented breach, cite the file, rule and affected hunk. A breach can block acceptance. Suppress smells where a documented standard endorses the pattern. Otherwise name each smell as a judgement call (for example, "possible Feature Envy") and quote the hunk.

A smell alone is not a finding. Lead the summary with any optional judgement calls, clearly labelled as optional. For example, preferring a flag over a documented null sentinel is optional if both work.

Report a finding when you can show a violated requirement, a reachable problem (such as contradictory output), or a concrete maintenance consequence for a change that is actually needed. Explain the consequence even for non-blocking findings. On follow-ups, report newly exposed problems even if the design was previously only a judgement call.
