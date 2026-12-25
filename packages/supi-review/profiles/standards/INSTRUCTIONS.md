Check the diff against the applicable documented repository standards and the smell baseline below. Skip checks enforced by tooling.

When a change introduces or replaces a user-facing workflow, check affected READMEs, tool descriptions and shipped skills for conflicting guidance, including unchanged sections. Cite both the changed behavior and the conflicting instruction.

For each breach, cite the file, rule and affected hunk. A documented breach can block acceptance. A smell alone is advisory: label it as a judgement call (for example, "possible Feature Envy"), quote the hunk and explain the consequence. Suppress smells where the documented standard endorses the pattern.
