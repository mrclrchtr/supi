# CLAUDE.md

## Scope

`@mrclrchtr/supi-core` is a pure library package. It provides shared config, context, settings, project-root helpers, and prompt-surface resolution. There is no pi extension. `@mrclrchtr/supi-settings` owns the `/supi-settings` command and its TUI.

## Ownership

- Settings modules own data and persistence; `supi-settings` owns the UI. Keep the shared API deliberate and small.
- Reuse core path/URI normalization, themed report helpers, and normalized-cwd registry storage across packages rather than copying them. Package-specific state unions and wait semantics stay with their owners.
- Debug producers own event meaning; `supi-debug` owns retention and display policy. `startDebugTimer()` is a no-op when Debug is disabled; pass a factory to `finish()` to avoid building event data on disabled hot paths.
- Both model-completion paths share stable affinity and OpenCode header policy. The provider-neutral simple path delegates output limits to Pi.

## Config gotchas

- Resolution order is `defaults <- global <- project`.
- `.pi/supi/` is a trust-gated project resource ([ADR 0028](../../docs/adr/0028-supi-project-config-trust.md)). Declare each section with `defineSupiConfigSection({ section, defaults, trustExemptKeys, disableOnlyKeys })`: `trustExemptKeys` only for keys without security, privacy, or cost impact; `disableOnlyKeys` for tool switches that an untrusted project may only turn off. Declare `.pi/supi/` directories with `declareSupiProjectResource()`.
- Every read that can apply project values takes a `SupiProjectTrust`: `supiProjectTrust(ctx)` in handlers, `supiProjectTrustOf(ctx | undefined, cwd)` for settings requests, `supiProjectTrustFor(cwd, piTrusted)` where only Pi's boolean is at hand, `UNTRUSTED_SUPI_PROJECT` where only exempt keys may apply. `fixedSupiProjectTrust()` carries an already resolved decision or a test value. Never pass `ctx.isProjectTrusted()` alone: it is true for a project that has only `.pi/supi/config.json`.
- `loadSupiConfig(spec, cwd, trust)` returns effective merged runtime config; `loadSupiConfigSectionForScope()` returns the applicable values of one scope; `readStoredSupiConfigSection()` returns stored values for settings screens, or for a consumer that applies them only after its own `isSupiProjectConfigTrusted()` check.
- Call `notifyIgnoredSupiProjectSettings(ctx)` from the package's own `session_start` handler; it warns once per session for all packages.
- Config merges are shallow per section; do not assume nested objects deep-merge.
- Set `PI_CODING_AGENT_DIR` in tests (for example with `vi.stubEnv`, restored by `vi.unstubAllEnvs()`) rather than mocking `os.homedir()` or mutating `process.env.HOME`; config paths resolve from Pi's agent directory on demand, including in `defineConfigSettings()`.

## Shared behavior gotchas

- The settings registry lives on `globalThis` with `Symbol.for("@mrclrchtr/supi-core/settings-registry")` so registrations survive jiti/symlinked duplicate module instances.
- Use `createSessionStateRegistry()` for workspace-keyed session state; share only the normalized-cwd storage plumbing.
- `settings-schema.ts` adapts fixed SuPi config to `SettingsModule`; it owns source resolution (`project`/`global`/`default`), typed parsing, scoped writes, Unset deletion, and structured `afterPersist` notifications.
- `modelPicker` fields include `disabled` by default; use `staticOptions` for host-owned sentinels and `includeDisabled: false` when disabling is not valid.
- `ScopedFieldValue.displayValue` includes the source badge for rendering; use `editValue` for editor prefills and concrete-choice comparisons. Do not parse the badge back out of display text.
- `walkProject()` intentionally skips `node_modules`, `.git`, and `.pnpm`.

