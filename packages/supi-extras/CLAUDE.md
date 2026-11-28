# supi-extras

## Ownership

Keep these small utilities flat. Shared clipboard behavior belongs in `clipboard.ts`; both copy-prompt and prompt-stash use it. Session capability snapshots belong in `supi-core/session`, while this package owns the selector and reconciliation of explicit tool choices.

## Gotchas

- **Tab spinner**: Pi sets the terminal title directly on `this.ui.terminal` during startup — it never flows through `ctx.ui.setTitle`. The spinner maintains the session name reactively via `createSessionNameTracker`; the per-tick `pi.getSessionName()` call now serves only as a stale-context canary.
- **Herdr**: `herdr.ts` runs only when `detectTerminalHost()` (`supi-core/terminal`) is `herdr-tui` and `ctx.mode === "tui"`. A herdr-core (Herdr app) terminal wins over leaked `HERDR_*` variables; the app needs no CLI calls, only quiet titles (#701). Title quieting lives in `isTerminalStatusExternal` (`supi-core/terminal`) so standalone `supi-ask-user` follows it too. Tab ownership is the label itself (all digits or `π ` prefix); keep it stateless. Emit `herdr:blocked` only in pairs: Herdr's Pi integration counts activations. Skip it while a progress UI is open (`PROGRESS_UI_START_EVENT`, `supi-core/session`): Pi reports loaders as `ui_prompt_start` too. Agent Run state labels use their own metadata source (`supi:pi:agent-runs`); Herdr replaces a source's presentation fields on each report, so sharing `supi:pi` would drop them. Never use `report-agent`: lifecycle state belongs to Herdr's `herdr:pi` integration. Read the tab from `herdr pane get`, not `HERDR_TAB_ID` (panes can move), and the reset position from `tab list` order, not `TabInfo.number`.
- **Prompt stash**: Persists to `~/.pi/agent/supi/prompt-stash.json`. `/supi-stash` uses `ctx.ui.custom(..., { overlay: true })` with restore, copy, delete, and clear-all actions inside the overlay.
- **Session capabilities**: Keep built-in and SDK tools out. Never expose or activate a tool that was inactive at startup. Keep unknown saved tool restrictions because Pi has no final tool-registration event. Apply only explicit tool choices after tree navigation. Group tools by `sourceInfo.source`; do not infer package identity from paths. Skill controls need the optional provider from `supi-skills`.
- **Capability profiles**: Profiles are scoped exclusion snapshots. Project profile access requires trust; saving a profile does not apply it to the live session. Defaults seed only eligible new/empty startup sessions.
- **Git editor**: Sets env vars unconditionally — pi runs headless and any editor invocation hangs.
- **Bash timeout**: In `tool_call`, inject the configured default only when `bash` has no explicit `timeout`; preserve caller values. Register settings during the factory, not in async handlers. Config section stays `bash-timeout` for compatibility with the former standalone package.
