---
status: accepted
---

# Select Review Profiles from the session and resolve them from the frozen target

Callers repeatedly transcribed the same rules, sometimes omitting criteria. A caller can instead select one repository-owned Review Profile per Review Task. The trusted project's session catalogue admits IDs and supplies short descriptions, not rule text. The Review Engine resolves the selected profile and all structured file or section references from the frozen after state before Dependency Bootstrap or reviewer execution.

[ADR 0023](0023-package-change-review-methods.md) supersedes repository-only ownership for change profiles. Frozen-target resolution still applies to every project field.

## Consequences

- A new ID needs a catalogue reload. A historical target cannot introduce an unlisted ID. Changes to an admitted profile or its sources apply to the next review of that state without a reload. Missing or ambiguous references fail preparation for the whole Review; there is no fallback to the caller's checkout.
- Unlike the automatic selection of Repository Instruction Files in [ADR 0019](0019-embed-repository-instruction-files-in-reviewer-packets.md), explicitly selected criteria can change in the change under review. This lets a project test revised standards immediately. Change tasks identify changed profile and source files to the caller and reviewer without changing the verdict. State tasks still receive only the frozen after state and expose no within-target change information. Separately, a Review Follow-up compares the task's current resolved Review Criteria with its direct predecessor Review Checkpoint and reports inter-round changes for both `change` and `state` tasks without changing the state-only target rule.
- Structured references supply original text in the hashed Reviewer Packet, not caller summaries. Explicit task instructions take precedence over profile guidance but do not waive source resolution. Neither can change the Reviewer Protocol, capabilities or result grammar. External references in freeform instructions retain the coverage rules of ADR 0019.
