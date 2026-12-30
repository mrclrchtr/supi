Trace reachable transitions, including those omitted by the specification.

1. **States.** Enumerate the states the change introduces or touches, including after deadlines. Each needs a next step or a deliberate end. For persisted state, trace what the previous implementation could have written. Follow at least one transition across the upgrade, including record reuse where applicable. Can different histories lead to the same current record but require different action?
2. **Correlated fields.** When several fields jointly describe a state, derive a compact matrix or rule from the writer and compare it with the reader. Which impossible combinations does the reader accept? Which valid ones does it reject? Check terminal failures, missing evidence and retries. Distinguish earlier attempts from the final one. Group counterexamples with the same cause into one finding.
3. **Statements.** Check every message a user or operator sees against every state in which it appears. Is it still true after a retry or restart?
4. **Concurrency.** Trace each decision from the read to the action it guards. Can a concurrent change invalidate that read? Check what the actual transaction isolation, locks or conditional writes guarantee.
5. **Partial failure.** For each pair of consecutive steps, what remains if the second never happens? Who finds out? Can a retry lose or duplicate an effect?
6. **Signals.** Trace return values, statuses and reports to their causes. Can the recipient distinguish causes that require different responses?

For each finding, name the check, cite the code and show a reachable sequence of events and its consequence.
