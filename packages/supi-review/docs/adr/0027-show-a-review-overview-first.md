---
status: accepted
---

# Show a Review Overview first

This partially supersedes [ADR 0021](0021-spill-long-review-reports-to-a-file.md). A report can fit Pi's output limits and still put every description into the containing Agent's context before it decides which findings need attention.

## Decision

- For foreground `review_run` and background `agent_result`, write the full report to a private Review Report Spill File and return a Review Overview as model-facing text. Use the same format for short reports and partial results, without a setting.
- List findings individually, blockers first and then by file and line. Keep titles, available locations, blocking status, impact, effort and confidence. Preserve the original `[taskId#position]` and any stable follow-up reference such as `F1`. Do not group findings or renumber them in display order.
- Give the file path and a `read` range per finding: `offset` is the first line (1-based), `limit` the line count. Bound the overview itself and explicitly disclose omissions. The full file remains available for paged reads.
- If writing fails, fall back to the former inline report, truncating with a warning when necessary.
- Change only model-facing delivery. Keep `structuredContent`, session checkpoints, verdicts and verification obligations unchanged. In particular, [Second Opinions](0026-verify-second-opinions-separately.md) still require independent verification of every finding.

## Considered options

- **Keep short reports inline.** Avoids a read for small reports but makes access depend on report length rather than which explanations the agent needs.
- **Add a setting.** Requires callers to support two normal formats without knowing in advance how much detail they will need.

## Consequences

Selective reads can reduce context use. Reading every finding can cost more than inline delivery because the overview, tool calls and repeated text also consume context. Even short reports now leave private files until the OS clears them. Callers that parsed inline descriptions must read the indicated ranges or page through the full file.
