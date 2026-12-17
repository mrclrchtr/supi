# @mrclrchtr/supi-code-intelligence

Keep `src/analysis/` independent of Pi. It owns evidence collection and refactor safety. Workflows return immutable typed outcomes without exposing providers, clients or managers.

`WorkspaceCodeIntelligenceSession` owns target resolution, readiness, provider selection, workflow coordination, session-local targets and plans, cancellation/progress and overview/instruction deduplication. Keep session state fields out of app wiring.

- Validate direct workflow calls independently of Pi schemas. Preserve completed-empty results, partial evidence and unavailability as distinct states. Throw from `execute()` for whole-workflow unavailability; return actionable error text for invalid usage. Zero matches succeed.
- Forward `signal` and `onUpdate` through `toWorkflowControl()`. Derive one absolute deadline per call (`DEFAULT_WORKFLOW_DEADLINE_MS`); pass the exact signal/deadline control through to providers.
- Assemble shared result policy only in `src/tool/result/assembly.ts`. Markdown and TUI render assembled facts independently; neither collects evidence or parses the other's output.
- Establish targets through LSP. Tree-sitter supplements semantic evidence; it cannot establish a target alone. Reject unknown or stale handles without selector fallback.
- Keep planning separate from mutation. Recheck fingerprints and edit safety under sorted per-file queues; preserve cross-file rollback.

## Headless inspection

`src/headless.ts` registers exactly `code_resolve`, `code_inspect`, `code_orientation`, `code_graph`, `code_find` and `code_health`. Keep refactors, settings, UI, commands and overview injection out. Both entry points share `registerInstructionDedup` in `src/app/app.ts`; add instruction-state handlers there. Never mix trusted and untrusted leases on a provider host.

## Read before changing

- Refactor planning or application: [planner/applier split](../../docs/adr/0002-refactor-planner-applier-split.md) and [queue ordering and rollback](../../docs/adr/0006-refactor-apply-file-mutation-queue.md). Check supported payloads in `src/session/refactor-types.ts` and `src/tool/schemas.ts`. In `src/analysis/refactor/apply.ts`, hold all queues through reread, `validateEditAgainstFiles()`, transformation and commit. Report rollback failures; there is no durable crash journal.
- `code_resolve`, handles, anchors or file outlines: [target identity](../../docs/conventions/code-intelligence.md#target-identity).
- `code_inspect`, `code_graph` or `code_find`: [inspection and search](../../docs/conventions/code-intelligence.md#inspection-and-search).
- Tool adapters, schemas, guidance or rendering: [tool results and routing](../../docs/conventions/code-intelligence.md#tool-results-and-routing).
- Provider leases, associations, diagnostics or `code_health`: [provider runtime](../../docs/conventions/code-intelligence.md#provider-runtime).
- Overview, `code_orientation` or instruction delivery: [workspace observations](../../docs/conventions/code-intelligence.md#workspace-observations).
