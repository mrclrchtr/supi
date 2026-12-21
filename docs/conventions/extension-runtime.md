# Extension runtime

## Settings registry

Before adding a SuPi setting or default, check whether Pi already controls the behavior. Prefer inheriting Pi's effective settings. Put personal preferences in the user's Pi settings; change a product default only when it should apply to all users.

Register a `SettingsModule` with `registerSettings()` from `@mrclrchtr/supi-core/settings` during the extension factory. Use `defineConfigSettings()` for fixed config sections; catalog-backed/multi-store modules implement the interface directly.

- Modules provide async `read()` and `apply()` and own persistence/refresh; the UI owns pending/error presentation.
- Preserve explicit versus inherited/default values: Inherit/Reset deletes the scoped key.
- Apply changes live where possible; a tool toggle follows [Setting-gated tools](tool-architecture.md#setting-gated-tools). A field read only at startup sets `requiresReload: true` (or `apply` returns `reloadRequired`) so `/supi-settings` offers the reload; never return an own "/reload" notice.

## Child session settings

- `pi.getSettings()` returns the parent session's effective settings, including project settings and overrides.
- Isolated `agent_run` tasks start with in-memory settings. Copy only the settings the task should inherit. For example, `DelegationController` applies the parent's `retry` section when present and otherwise leaves Pi's retry defaults in effect.
- Ambient profiles (`tools: "ambient"`) load Pi settings for the task's working directory, which can differ from the parent's. Preserve those settings rather than applying parent overrides.

## Events and sessions

- `pi.on("tool_result")` can modify output after execution; `pi.on("tool_call")` can mutate input or block execution, not add result content.
- Use `session_shutdown` for cleanup, not `session_end`.
- `session_info_changed` fires on display-name changes via `/name`, RPC, or `pi.setSessionName()`; use it for reactive titles.
- Use `pi.events` for extension-to-extension communication; prefer `pi.on()` for Pi lifecycle events.
- `createAgentSession()` children do not bubble `agent_start`/`agent_end` to parent handlers; signal activity through `pi.events`.
- Emit `supi:working:start` / `supi:working:end` via `pi.events.emit(name, { source: "supi-<pkg>" })` for long-running work; `tab-spinner` listens. Always emit `end`, including on failure, cancel, and timeout. Background language-server work with no caller (the TypeScript project warm-up) is shown in the LSP footer through `ProjectServerInfo`, not through `supi:working`.
- Agent Runs with the Ambient Capability Policy load discovered extensions in the same process, sharing their module state with the parent. Keep extension state per `pi` (closure or `pi.events`), not module-level; an extension that serves only the user returns early when `isAgentRunChild(pi)` from `@mrclrchtr/supi-core/session` is true.
- Wrap agent runs whose result the session abandons (such as side branches left with `navigateTree`) in `runSideRun()` from `@mrclrchtr/supi-core/session`; it pairs `supi:side-run:start`/`end` so listeners such as prompt suggestions skip that run.

## UI and titles

- `ctx.ui.theme` has no `"info"` color; use `"accent"` / `"dim"` for info-level UI.
- Pi sets titles on `this.ui.terminal` at startup and `/name`, bypassing `ctx.ui.setTitle`. Recompute with `pi.getSessionName()` and `ctx.cwd` instead of intercepting `setTitle`.
- `ctx.ui.select()` accepts only `string[]`; encode metadata in labels (e.g. `"[id] name"`).
- `ctx.ui.custom()` reports OSC 7501 program status only with `blocked: { kind, message }` (typed in `ExtensionUIContext`, absent from Pi docs). Pass it for overlays that wait for the user after background work, not for loaders. `select`/`input` default to `"question"`, `confirm` to `"permission"`; override with `blockedKind`.

## Bash hooks

- `createBashTool` applies `commandPrefix` **before** `spawnHook`; hooks needing raw commands must strip the prefix and reapply it to the result.
