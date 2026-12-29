---
status: accepted
---

# Resume Second Opinions with the original reviewer

> **Partially superseded by [ADR 0031](0031-guard-review-submissions.md).** A guarded Second Opinion can retry submission automatically within the same attempt. An explicit Review Resume still pins the original reviewer.

A timeout can interrupt a useful inspection just like a temporary provider outage. Extend [Review Resume](0029-resume-interrupted-inspections.md) to both interruptions for Second Opinions, without enabling automatic retries, Review Follow-ups or Fix Verification. In either delivery mode, retain only complete inspection exchanges and require the same verified target and criteria.

## Consequences

- Reapplying the current slot model could send private evidence to a different provider and change the comparison. Pin the original model and thinking level instead, even after slot removal. Recheck trust and model availability; never restore old credentials or tool access.
- Give each explicit attempt the current slot timeout, or the last valid budget if the slot is missing or invalid. Changing the budget does not change the reviewer.
- A linked attempt requires the Review Pilot and the same verified Primary Review link. Measure attempts separately under the original slot. An interrupted attempt costs resources but supplies no verdict or findings for comparison.
