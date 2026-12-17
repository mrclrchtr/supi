# Code Intelligence workflows

Paths below are relative to `packages/supi-code-intelligence/`.

## Target identity

- Route anchor and symbol resolution through `src/session/target-workflow.ts` and `target-store.ts`. Require a concrete active workspace client or successfully routed file client, not just runtime ownership. Fresh handles may still serve structural consumers after LSP loss.
- Require a real symbol at an anchor. For whitespace or comments, recommend `code_inspect`. Position-strict consumers require a [name anchor](../adr/0003-code-symbol-name-declaration-anchors.md).
- Hash cwd, file, name, canonical kind, container, declaration line/occurrence and file fingerprint. Distinguish overloads by canonical declaration line/occurrence. Exclude display and name-anchor positions so repeated observations can refine anchors and confidence without changing IDs.
- Exact structural name-anchor evidence may refine an underspecified LSP kind for identity only. Display and filter by provider-reported kind. For a valid query with only wrong-kind candidates return a typed Symbol-kind mismatch with bounded handles. Union semantic and structural provenance monotonically, independently of confidence and selector origin.
- Build the File outline from every provider-reported declaration. Preserve exact completeness, canonical cross-provider matching, successful discovery-provider provenance and conservative confidence across the entire outline. Fingerprint once and register only visible declarations, never a synthetic file-position handle. Empty files succeed.
- Rank proven top-level declarations first, then preserve source order. Use `childDeclarationLevel()` from supi-code-runtime for top-level, member, local or unknown. Count unknown levels explicitly; flat LSP `SymbolInformation` stays unknown even with `containerName`. Count locals, imported names, export-list names and re-export statements as `notListed` (`file-outline-omissions.ts`).

## Inspection and search

- `code_inspect`: validate a readable regular file and UTF-16 bounds before providers. Report point-local facts and the narrowest provider-reported enclosing range. Preserve each section's status; throw for unavailability only if every substrate is unavailable.
- `code_graph`: callees describe source shape, not symbol identity. Canonically normalize semantic locations before containment, declaration filtering and deterministic deduplication. Disclose invalid locations as partial evidence, not external references.
- `code_find`: keep modes independent without fallback or inferred test identity. AST calls match written names. Use `src/analysis/search/ast-scan.ts` for operation eligibility. Reject exact ineligible files; report unsupported-only directories as unavailable. Disclose policy exclusions in mixed scopes without marking them partial. Runtime limitations remain partial. Share one absolute deadline across enumeration and substrate work.

## Tool results and routing

- Each `execute.ts` calls the session workflow and delegates final content and details to its `result.ts` builder (`finish*Result`). Bound graph evidence once in assembly so Markdown and structured details share list metadata.
- `boundCodeToolResult` in `src/tool/infra/truncate.ts` limits content to Pi defaults (2,000 lines / 50 KB), leaving structured details intact. Spill full content to a temporary file. For otherwise unshortened output hitting the safety limit, use `truncateHeadToSpill` from `@mrclrchtr/supi-core/spill` and give the continuation `read` offset.
- Use closed one-key objects for exact-one schemas instead of TypeBox unions or literals. Apply [prompt placement](../pi/tool-guidance.md) once per fact: `description` for selection, preconditions and no-fallback rules, `promptSnippet` for the capability phrase, `promptGuidelines` for cross-tool routing and schema descriptions for parameter mechanics. Account for the Pi startup allowlist and per-session `/supi-capabilities` choices: mention other tools in routing guidance only when available.
- After renderer changes, `/reload` and check collapsed and expanded output with `tui_render` (enable `debug.tuiRenderTool`; use `format: "marked"` for tone).

## Provider runtime

- Derive one opaque Debug Operation ID in each public tool's registration closure. Forward only through explicit `WorkflowControl` and `CodeRequestControl`. Keep Pi's raw `toolCallId` out of storage and forwarding. Avoid async context. Normal results, ambient lifecycle events and direct library calls carry no ID.
- `WorkspaceCapabilityAdapter` reads supi-code-runtime capability state and `WorkspaceLspRuntime`. Follow [shared host leasing](../../packages/supi-code-intelligence/docs/adr/0001-share-provider-hosts-with-headless-child-sessions.md). Start LSP and one Tree-sitter Structural Worker per canonical workspace. Keep parser work off the parent thread and await shutdown after the last lease.
- Share one immutable [file association](../../packages/supi-code-intelligence/README.md#cc-file-associations) snapshot between providers. Compile one rule set over slash-separated paths with `*`, `?`, `**`, character classes and brace alternatives, independent of platform glob defaults. Unmatched paths keep their suffix default. After config or trust changes end all leases and start a new session; associations and automatic path rules are host-scoped.
- Read-only semantic providers return `CodeQueryResult<T>`. Change the LSP runtime, composite provider, in-memory `TestCapabilityAdapter` and behavior tests together.
- Disable languages with `lsp.servers.<language>.enabled: false`. With all definitions disabled publish `disabled`, not `ready`. Keep inventory separate from five-branch Semantic health. Diagnostics require an active ready server; concrete evidence outweighs lagging capability publication. Refresh attempts recovery before deriving final state.

## Workspace observations

- Use [bounded workspace observations](../../packages/supi-code-intelligence/docs/adr/0003-bounded-workspace-orientation.md) for collection, descriptions, budgets, warnings and captures. Orientation reports direct filesystem, parsed configuration or explicit provider evidence.
- Fix `code-intelligence.overviewEnabled` for the session (default true, project values require trust, non-booleans fail closed). Claim the hidden Overview atomically through session behavior and inject with `display: false` only when enabled. Release failed claims. On reload, resume or branch reconstruction check the active branch for `code-intelligence-overview`.
- Directory Orientation delivers configured instructions once per branch and names skipped files. Record supplied snippets and full `read` results; reset after compaction. Budget instructions separately within the final tool safety limit.
- Measure changes from the repo root with `node scripts/render-overview.mjs [dir]`. Update [checked examples](../../packages/supi-code-intelligence/docs/orientation/target.md) for format changes. If inclusion changes, also update [Workspace overview](../../packages/supi-code-intelligence/README.md#workspace-overview) and Overview rows in both `skills/claude-md-improver/` and `skills/claude-md-revision/` (SKILL.md and shared references).
