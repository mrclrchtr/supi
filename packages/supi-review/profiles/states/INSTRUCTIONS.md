Trace reachable transitions, including those omitted by the specification.

1. **States.** Enumerate the states the change introduces or touches, including after deadlines. Each needs a next step or a deliberate end. For persisted state, trace what the previous implementation could have written. Follow at least one transition across the upgrade, including record reuse where applicable. Can different histories lead to the same current record but require different action?
2. **Statements.** Check every message a user or operator sees against every state in which it appears. Is it still true after a retry or restart?
3. **Concurrency.** Trace each decision from the read to the action it guards. Can a concurrent change invalidate that read? Check what the actual transaction isolation, locks or conditional writes guarantee.
4. **Partial failure.** For each pair of consecutive steps, what remains if the second never happens? Who finds out? Can a retry lose or duplicate an effect?
5. **Signals.** Trace return values, statuses and reports to their causes. Can the recipient distinguish causes that require different responses?

For each finding, name the check, cite the code and show a reachable sequence of events and its consequence.
