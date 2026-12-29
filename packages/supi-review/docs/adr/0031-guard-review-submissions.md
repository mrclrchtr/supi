---
status: accepted
---

# Guard terminal submissions without restarting inspection

A Reviewer can stream text or start another submission after beginning `submit_review`, consuming its budget without ever executing the tool. Interrupt that response on the first non-whitespace text or distinct submission, not on thinking, silence or argument size. Use the existing [evidence gate](0024-require-target-evidence-before-submission-recovery.md) and bounded Submission Recovery Turns without starting a fresh inspection.

## Considered options

[ADR 0030](0030-resume-second-opinions.md) ruled out automatic retries for Second Opinions. Waiting for an explicit Review Resume can lose the remaining budget and repeat inspection. Instead allow only guarded submission recovery, first with the original reviewer and then with a distinct configured recovery model. The latter can receive private history and incur charges. Keep inspection attribution separate from submission attempts and never extend the deadline or override cancellation. If those turns are exhausted, offer an explicit Review Resume under the original trust and snapshot rules, preserving inspection evidence but not the interrupted submission or recovery turns.
