# supi-context

Observability for how a pi session occupies and approaches its context-window limit.

## Concepts and surfaces

- **Context Pressure Snapshot** — the agent-facing, constant-shape capacity reading. `context_report({})` defaults to this concise mode; it intentionally excludes diagnostic inventories.
- **Context Usage Report** — the human-facing diagnostic report. `/supi-context` is registered only in TUI mode and appends a custom entry, so it stays visible in the transcript without entering LLM context.

`context_report` declares an output schema and returns the same public object as native `structuredContent` and compact direct-call JSON. Full mode adds only focused `attribution` (categories with an `unattributed` remainder, prompt sections with sourced parts, description-free tool declarations, injected files). Oversized full results return snapshot fields plus `attributionFile: { path, bytes }`; the ephemeral file contains the complete focused result. Categories never overlap. Every estimate is multiplied by the calibration factor (`calibration.ts`: measured input of the latest valid request / estimate of its prefix, only while Pi reports a measured total); `unattributed` absorbs the rest of the difference to the measured total. Never scale categories onto the total. Mode-specific `details` retain the separate human report, including text and provider telemetry excluded from machine results.

## Shared capacity model

Both surfaces and diagnostic analysis share `usedTokens`, effective `reserveTokens`, `headroomTokens`, usage/pressure percentages, and factual `compacted` state. Attribution categories must never contain capacity-only values.

Use `@mrclrchtr/supi-core/report` for shared themed report primitives.

## Gotchas

- Context category estimates for user messages and tool results must use Pi’s `estimateTokens()`; text-only counting omits image cost and diverges from fallback snapshots.
- Attribute the prompt and tools from the transcript's system messages (`getCurrentSystemMessage()` from `@earendil-works/pi-ai`), never from the rendered `ctx.getSystemPrompt()`: Pi's `estimateTokens()` already counts system messages, and only the transcript carries descriptions rewritten by `prepareLoadout`. The prompt text is a fallback only before the first request.
- The cached `event.systemPromptOptions` from `before_agent_start` supplies `hiddenTools` and per-tool `toolGuidelines`; `toolSnippets` lists every registered tool, so never read it as the sent tool list.
- `/supi-context` entries persist the analysis; `ContextReportComponent` must keep rendering entries from earlier analysis shapes as a notice.
- The project-context files split native instruction files (`AGENTS.md`, `CLAUDE.md`, etc.) from other context files.
- Auto-compaction settings are read when analysis runs. Its reserve is effective only while auto-compaction is enabled.
- The human command must use `pi.appendEntry()` plus `pi.registerEntryRenderer()`, never `pi.sendMessage()` or a custom-message renderer.
- `context_report` stays registered; `syncContextReportTool()` activates it from `agentToolEnabled` per session and on settings changes, so a toggle needs no `/reload`.
