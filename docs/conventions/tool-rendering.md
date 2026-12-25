# Tool Rendering Convention

This document defines SuPi's human-facing transcript convention for Pi tools. SuPi policy is stricter than Pi's optional renderer API. For Pi API rules, see [Pi Extension Tool Guidelines](../pi/tool-guidance.md#rendering-and-tui-rules).

A tool has separate surfaces:

- **Agent surface** — Final `content` text or image blocks. Pi stores this content in the tool-result session entry and uses it as model-facing tool-result content. The content can already be bounded or truncated. Collapsing or expanding the TUI does not change it. Partial `onUpdate()` content is not sent to the model or stored in the session.
- **Human transcript surface** — `renderCall` and `renderResult` components. Pi uses these in the interactive TUI. Current-session HTML export can also reuse them for custom tools. Standalone `pi --export` has no active extension tool definitions and does not reuse extension renderers.
- **Script surface** — Final `structuredContent`, declared by `outputSchema`, for native programmatic callers such as codemode. This is separate from UI details and direct-call text; text/UI preview limits must not silently truncate script data.
- **Details surface** — Final `details` metadata for UI, logs, and state reconstruction. Pi stores it with the tool result. Pi does not automatically send it to the model as tool output. Partial `details` from `onUpdate()` are transient runtime data unless the final result includes them.
- **Transient UI** — `ctx.ui.custom()` components shown while a tool runs. This is separate from transcript rendering.

## Scope

Every non-trivial SuPi tool that produces a result in the Pi transcript must define `renderCall` and `renderResult`, or document an explicit exception. Do not rely on Pi's generic fallback for normal SuPi tools. A deliberately machine-only tool may use the fallback only when its package documents that choice.

This convention covers the transcript result. It does not define a temporary form or overlay opened during execution.

### Interactive execution is separate

A tool may open a temporary form with `ctx.ui.custom()`. The tool still needs a transcript renderer when its result appears in session history.

`renderShell: "self"` is not an interactive or fullscreen exemption. It replaces Pi's default `Box`. The tool then owns its outer framing, padding, and background. It does not open a form or take keyboard input by itself.

`ask_user` is an example of both surfaces:

- `packages/supi-ask-user/src/ui/form.ts` opens the temporary form.
- `packages/supi-ask-user/src/tool/ask_user/render.ts` renders the completed tool result.

Every custom message sent with `display: true` needs a `registerMessageRenderer()` in the same package; Pi's fallback shows the raw `[customType]` header and model-facing `content`. `scripts/__tests__/message-renderers.test.mjs` enforces this; record intentional exceptions in its `FALLBACK_ALLOWED` list with a reason. Custom messages and durable custom entries use different APIs. Use `registerMessageRenderer()` for `pi.sendMessage()` messages and `registerEntryRenderer()` for `pi.appendEntry()` entries. Build their chrome from `message.details` or `entry.data`; do not recover structured facts from message text.

## Renderer registration

Keep `renderCall` and `renderResult` on the tool definition for normal SuPi tools. `pi.registerToolRenderer()` is not a replacement requirement. Use it when rendering must be separate from tool registration:

- Render historical calls before an MCP server connects.
- Customize a built-in or third-party tool without replacing its execution.
- Supply fallback renderers for explicit tool names.

Resolvers run in extension load order. `next()` returns the selection from the remaining resolvers, then the registered tool. Use `next() ?? fallback` to preserve that selection and supply only a missing renderer set; this is not a per-slot merge. Return `next()` for tool names the resolver does not own. Avoid a global fallback for unrelated tools.

The extension that registers the resolver must still load. This API does not make renderers from an absent extension available. Handle missing or old `details`, and test resumed calls, resolver order, error results, and current-session HTML export when adding a resolver.

API reference: `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` § Custom Rendering and `ToolRendererResolver` in `dist/core/extensions/types.d.ts`.

## Renderer lifecycle

Check the paths the renderer supports. Calling a slot returns a component; drawing it with `render(width)` can happen later.

| Path | What to verify |
| --- | --- |
| Live TUI | The call can appear before any result. On a result update Pi invokes `renderCall`, then `renderResult`, before drawing the row. A header that needs result data must read shared state at draw time. |
| Update transitions | For facts that must stay visible, render consecutive updates from the real producer, including the final result or error. Assert the fact after each replacement, not just in isolated fixtures. For example, follow the assigned model from freeze through bootstrap, then check the actual model after recovery or a failed follow-up. |
| Running preview | `tui_render` with `running` draws only the started call, before any `onUpdate()`. It cannot verify timer ticks or nested progress. Test those with real partial updates. |
| Current-session HTML export | Pi draws the call immediately, then renders the result collapsed and expanded. A later update to `context.state` cannot change the exported header. Keep the outcome visible in the result if the header was already drawn. |
| Result without a call | Export can render a result without a matching call component. Test `renderResult` with fresh state; it must not depend on `renderCall` initializing the row. |
| Session restore | Rebuild from stored arguments and final result. Test with empty in-memory caches and no earlier partial updates. Distinguish unknown outcomes from successes. |
| Expand and collapse | Switch views while running and after completion. Reuse `lastComponent` only with a compatible renderer. Stop timers on completion even if the user switched views. |

For elapsed-time simulation, read `context.state[RUNNING_PREVIEW]` in `renderCall` during execution. Set `applied` only when the view uses `elapsedMs`. Use the supplied time instead of starting a timer. See the [row-local contract](../../packages/supi-core/src/running-preview.ts), [capture implementation](../../packages/supi-core/src/renderer-capture.ts) and [Bash example](../../packages/supi-extras/src/bash-compact.ts).

Pi call order: `node_modules/@earendil-works/pi-coding-agent/dist/` → `modes/interactive/components/tool-execution.js`, `core/export-html/index.js` and `core/export-html/tool-renderer.js`.

## Slots

### `renderCall`

`renderCall` should show a compact call header, preferably on one line. Include the tool name and the most useful arguments. Do not print large arguments, secrets, or the full prompt. Arguments can be incomplete while Pi streams the tool call, so guard optional fields. Use `context.argsComplete` as a live-stream optimization hint, not as the only condition for required content. A restored row does not run through the live argument-completion transition.

The renderer receives `(args, theme, context)` and must return a Pi TUI `Component`.

```ts
// Example: supi-web's web_fetch_md
renderCall(args, theme) {
  return renderToolCall(
    "web_fetch_md",
    args.url ?? "",
    theme,
    args.outputMode,
  );
}

// Example: supi-code-intelligence's code_graph
renderCall(args, theme) {
  return renderGraphCall(args, theme); // "code_graph → references of myFunction"
}
```

### `renderResult`

`renderResult` receives `(result, { expanded, isPartial }, theme, context)`. The options describe the requested view and the current execution state.

Use `context.isError` for a Pi execution failure. The renderer API does not define `result.isError`.

```ts
renderResult(result, { expanded, isPartial }, theme, context) {
  if (isPartial) {
    return new Text(theme.fg("warning", "Searching…"), 0, 0);
  }

  if (context.isError) {
    return new Text(theme.fg("error", "code_graph failed"), 0, 0);
  }

  const details = result.details as GraphDetails | undefined;
  // Build the settled view from details.
  return new Text(formatSummary(details, expanded, theme), 0, 0);
}
```

Use `context.args` in `renderResult` when the result view needs call arguments. Use `context.state` only for data shared by the call and result slots. Use `context.lastComponent` when an existing component can be updated in place.

#### Collapsed (default)

The settled collapsed view is a compact human-readable summary. Build its status, counts, badges, and key metrics from structured `details` data.

```text
6 results · confidence high
Fetched Markdown (1,234 chars, 42 lines)
1 file with issues
```

Do not dump arbitrary agent-facing content into the collapsed view. A deliberately small result may show its content directly, but it must still remain bounded and readable. One or two lines is the normal target. A bounded list of task progress rows is acceptable for a multi-task partial result.

#### Expanded

The expanded view provides more human-facing detail. It may contain structured sections, evidence lists, bounded body text, or an optional raw Markdown detail view.

Large output, long lists, diffs, and file contents must remain bounded. If the agent-facing output was truncated or written to a file, show the truncation state and the full-output path when available. Do not promise data that is not available in `content` or `details`.

Structured tools should build their primary body from `details`. Text tools may show `content` as the expanded body. In both cases, never parse Markdown `content` to create TUI chrome.

#### Partial (streaming)

Long-running tools should call `onUpdate()` with a small progress payload. Pi passes `isPartial: true` to `renderResult` for these payloads and `isPartial: false` for the final result. Pi treats each update as a complete partial result; it does not merge updates or copy them into the final result. Calls made after `execute()` settles are ignored.

Partial `details` can have a different or incomplete shape than the final result. Treat optional fields as optional.

#### Error

Show a clear error state when `context.isError` is true. Pi sets this state when `execute()` throws. Validation failures, blocked calls, and hook failures can also produce an error result. Returning text such as `"Error: ..."` is still a successful tool result, so domain-level errors need their own status in `details` when the tool uses that pattern.

## The details contract

When a custom renderer needs structured facts, return final `details` from `execute()` and include partial `details` in each `onUpdate()` payload:

```ts
interface SearchDetails {
  resultCount: number;
  confidence: "high" | "medium" | "low";
  evidenceLists: EvidenceList[];
}

return {
  content: [{ type: "text", text: modelOutput }],
  details: {
    resultCount: 6,
    confidence: "high",
    evidenceLists,
  } satisfies SearchDetails,
};
```

Keep `details`:

- JSON-serializable, because Pi stores it in session data.
- Typed and stable across reload, resume, and branch reconstruction.
- Small enough for session storage. Do not duplicate a large body when a summary or file path is enough.
- Free of secrets and other data that should not persist in the session.

`details` may be `undefined` for a deliberately simple result. A renderer must handle absent or malformed details without crashing.

Keep `content` concise and model-relevant. Pi does not automatically truncate custom tool text. For large results, use Pi's default limit of 2,000 lines or 50 KB, whichever is reached first. Tell the model when output is truncated, and provide a full-output path when practical. See [Output Size](../pi/tool-guidance.md#output-size).

## Dual-surface rendering

The human surface has two independent parts:

- **Chrome** — the call header in `renderCall`, plus result status, badges, counts, evidence disclosures, and section controls in `renderResult`. The call header uses tool-call arguments. Result chrome uses `details` and Pi state such as `options.isPartial` and `context.isError`.
- **Body** — the main human-facing result. Structured tools use `details` for the primary body. Text tools may use `content` as an optional expanded body or raw Markdown detail.

Do not parse Markdown `content` to recover structured facts. It is valid to pass `content` to a Markdown component for body rendering. Markdown and TUI are independent projections of the same underlying result evidence. See [Tool package architecture](tool-architecture.md) for the result-assembly rule.

### Program-specific Bash views

Treat expansion as a way to inspect diagnostics, not as a switch for what the model receives.

- **Collapsed:** Show the operation, target and status. Add elapsed time, phase or a short failure reason when reliable and space permits. Never hide additional shell actions behind a summary.
- **Expanded:** Keep the original command and available raw output. For `devkit land --jsonl`, show decoded events instead of duplicating the stream. Include raw output for unknown events, malformed or truncated streams, and missing final results. Show phase history and failure details when supplied. If logs are retained separately, show how to inspect them on demand. Distinguish missing or truncated output from an empty log.
- **Model:** A renderer must not change execution or the tool result. Collapsing output saves screen space, not model context. When designing a CLI integration, prefer a compact structured result with access to verbose logs on demand. Do not fetch logs automatically on expansion or replay.

## Shell, fallback, and component rules

- Pi wraps ordinary tool renderer output in a default `Box` with padding and background. Do not add outer padding. For `Text`, use `(0, 0)` unless the tool uses `renderShell: "self"`.
- With `renderShell: "self"`, the tool provides its own framing, padding, and background. Use it only when the default shell prevents the required layout.
- For an ordinary custom tool, a missing or failed `renderCall` falls back to the tool name. A missing or failed `renderResult` falls back to plain output derived from `content`.
- A built-in override inherits each omitted renderer slot from the built-in tool. If the selected renderer throws, Pi uses the generic fallback for that slot.
- Each custom component must fit every rendered line within the supplied width and implement `invalidate()`. Invalidation must clear render caches and rebuild stored themed strings. See [TUI Components](https://github.com/earendil-works/pi-mono/blob/main/packages/coding-agent/docs/tui.md).

## Shared ownership

Do not create a shared cross-package TUI component library. Each package owns its tool renderer and its tool-specific presentation policy.

Pure, domain-neutral formatters may be shared when the shared package owns the meaning. A formatter such as an evidence badge is different from a package-independent tool renderer.

For aligned report tables, use `formatColumns()` from `@mrclrchtr/supi-core/report`: it sizes each column from the cells shown, caps it with `maxWidth`, and shrinks one `flex` column to fit the width. Fixed `padEnd(n)` widths let one long name or label shift every column after it.

## Keybinding hints

The default binding for `app.tools.expand` is `Ctrl+O`, but users can change or disable it. Use the injected render-context `keyText()` and `keyHint()` functions, not static imports: an extension's own Pi copy may not know the host's bindings. Show `context.keyHint("app.tools.expand", "to expand")` only when `context.keyText("app.tools.expand")` is non-empty. Do not hardcode `Ctrl+O` in rendered UI text.

## Offline previews

Use `pnpm renderer:preview` before reloading Pi. Each invocation loads the current worktree, including uncommitted edits, in a fresh process. Static fixtures only draw examples. The `github-sources` scenario below also executes tools. Use `tui_render` after reload to redraw calls stored in the active session without executing them again. Both use the same [capture module](../../packages/supi-core/src/renderer-capture.ts).

```bash
pnpm renderer:preview --help
pnpm renderer:preview codemode batch-failure --width 20,40,80
pnpm renderer:preview codemode success --expanded
pnpm renderer:preview bash running --format marked
pnpm renderer:preview agent_run success --expanded
pnpm renderer:preview agent_result pending --width 32,80
pnpm renderer:preview review_run mixed --format marked
pnpm renderer:preview consulting_run failure
screenshots/tapes/record.sh supi-extras-codemode
```

- Define static examples in the owning package's `__tests__/helpers/renderer-fixtures.ts` and register them in the [CLI](../../scripts/renderer-preview.mjs). Pass the renderer chain from [withOfflineRenderer](../../packages/supi-test-utils/src/renderer.ts) to `captureToolRow`. Supply transient state explicitly when a fixture needs it.
- Reuse the fixture in integration tests. Assert visible facts and check `rendererErrors` so a generic fallback cannot hide a broken renderer. Use `plain` for text, `marked` for theme tokens and `ansi` for terminal recordings.
- The [Codemode tape](../../screenshots/tapes/supi-extras-codemode.tape) records the success fixture without credentials or a model. Review the PNG before committing it.

For direct renderer tests where color conveys state, use [`createMarkedTheme()`](../../packages/supi-test-utils/src/marked-theme.ts) from `@mrclrchtr/supi-test-utils`. Assert the relevant tone, not the whole rendered row. Use a generous width because the markers take space.

### Inspect a collected Review offline

```bash
pnpm renderer:preview review_run github-sources --format marked --width 32,120
```

This prepared scenario runs real `review_run` and `agent_result` tools with scripted Pi responses and a local `gh` stand-in. It needs Git but no credentials, provider requests or GitHub access. It commits only in a temporary repository. Two tasks share `Acceptance`; another selects `Output`. The scenario changes the issue, continues the three conversations and collects the second Background Review. It prints the final `agent_result` model text and structured data once, then draws that same call collapsed and expanded at each width. `--expanded` is unnecessary here.

Check grouped selections and 12-character hashes in the overview against full `issueSources[].sha256` and `excerptSha256` values in `structuredContent`. Look for `[dim]` sources and `[warning]` changes in the wide expanded view. Collapsed rows show a dim count. A generic fallback means a renderer is absent; renderer failures exit unsuccessfully and identify the failing slot or, for a component draw error, the view and width. A missing result or structured output is a separate execution problem.

The repository, Pi configuration and full reports live under one `supi-preview-*` directory in the system temporary directory. The CLI removes it after success or a handled error, so printed report paths expire. After an interruption (including Ctrl+C), check the path printed on stderr at startup and remove only that run's directory if it remains. To check a local renderer edit, rerun the command without reloading the parent session.

### When to use live probes

Only use [the RPC probe](../../scripts/pi-rpc-probe.mjs) when checking actual provider responses, credentials or live session events. It has no TUI view. Live prompts and tools can send private data to providers, incur charges and change files or external state. RPC writes **all raw events** to `/tmp/pi-rpc-probe-events.jsonl` by default. Pass `--events` with a path in a private temporary directory, keep the log out of shared output and remove the directory after inspection. Collect background results before exit. `probe:tool` also makes live provider calls. For fullscreen interactions see [the TUI probe](../../scripts/pi-tui-probe.mjs). No live probe is required for CI or Land.

## Review checklist

Inspect changed renderers with representative calls in both collapsed and expanded views. Check long inputs at narrow widths for wrapping and truncation. After `/reload`, use `tui_render` with `format: "marked"` on a matching call to verify theme colors. It uses the loaded renderers, not source edits made since the last load. Check the applicable [lifecycle paths](#renderer-lifecycle) separately.

Before merging a tool, check that its renderer:

- Shows a compact call header from safe, bounded arguments.
- Handles collapsed, expanded, partial, and `context.isError` states.
- Handles missing or incomplete `details`.
- Shows equivalent summaries for equivalent input forms, including multiline and truncated values.
- Builds result chrome from `details`, not by parsing Markdown.
- Discloses truncation and continuation paths.
- Keeps settled output compact and progress output bounded.
- Fits custom components to the available width and supports invalidation.
- Aligns tabular rows with data-sized columns (`formatColumns()`), not fixed pad widths.
- Has focused tests for the main states.

## Package examples

These files show package-specific patterns. Check the complete tool registration against the review checklist before you copy a pattern.

- **Simple text helpers**: `packages/supi-web/src/tool/render.ts` — `renderToolCall` and `renderCollapsibleTextResult`
- **Structured code tools**: `packages/supi-code-intelligence/src/tool/<tool>/tui.ts` — per-tool renderers sharing `packages/supi-code-intelligence/src/ui/tui/common.ts`
- **Stateful multi-task tool**: `packages/supi-agent/src/tool/agent_run/render.ts` — bounded progress and conversation views
- **Review results**: `packages/supi-review/src/tool/review_run/render.ts` — task verdicts and structured findings
- **Blocking interactive form**: `packages/supi-ask-user/src/ui/form.ts` opens the form; `packages/supi-ask-user/src/tool/ask_user/render.ts` renders the transcript result
