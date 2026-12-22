<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-core">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-core/assets/social-preview.png" alt="SuPi Core" width="100%">
  </a>
</div>

# @mrclrchtr/supi-core — Shared building blocks for SuPi extensions

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers)

A TypeScript library that gives Pi extensions the same config files, `/supi-settings` pages, model-request policy, Debug events, and session and terminal helpers that the SuPi extensions use.

| | |
|---|---|
| For | Extension authors and SuPi maintainers, through TypeScript entry points. It registers no tools, commands, or settings by itself. |
| Context cost | None by itself ([details](#context-cost)) |
| Needs | Pi: `@earendil-works/pi-coding-agent`, `pi-ai`, `pi-tui`, and `typebox` as optional peer dependencies |
| Status | Library. Every SuPi extension package bundles it; Pi users do not install it. |

## Install

Pi users get this library inside each SuPi extension package; do not install it with `pi install`. To use it in your own extension:

```bash
pnpm add @mrclrchtr/supi-core
```

The Pi packages and `typebox` are optional peer dependencies. A Pi extension already has them.

## Entry points

Import from a domain subpath, so your extension loads only what it uses. `@mrclrchtr/supi-core/api` re-exports all domains except `git`, `input`, and `renderer-capture`; use it when you need symbols from three or more domains. The package root (`@mrclrchtr/supi-core`) is not exported.

| Subpath | Use it to | Main exports |
|---|---|---|
| `./config` | Read and write SuPi config sections under project trust | `defineSupiConfigSection()`, `declareSupiProjectResource()`, `loadSupiConfig()`, `loadSupiConfigSectionForScope()`, `readStoredSupiConfigSection()`, `writeSupiConfig()`, `replaceSupiConfigSection()`, `removeSupiConfigKey()`, `getSupiConfigPath()`, `supiProjectTrust()`, `supiProjectTrustOf()`, `supiProjectTrustFor()`, `fixedSupiProjectTrust()`, `UNTRUSTED_SUPI_PROJECT`, `isSupiProjectConfigTrusted()`, `findIgnoredSupiProjectSettings()`, `notifyIgnoredSupiProjectSettings()` |
| `./settings` | Add a page to `/supi-settings` | `registerSettings()`, `defineConfigSettings()`, `SettingsModule` and field types |
| `./prompt-surface` | Let users change the description and usage rules of a tool | `resolveToolPromptSurface()`, `notifyToolPromptSurfaceDiagnostics()` |
| `./context` | Mark injected text and name the owner of tools and prompt sections | `wrapExtensionContext()`, `declareToolOwner()`, `declarePromptSection()`, `registerContextProvider()` |
| `./llm` | Send model requests outside the conversation through Pi | `completeModelRequest()`, `completeSimpleModelRequest()`, `callWithJsonResponse()`, `withRetry()` |
| `./model-selection` | List the models a user can pick, with Pi's `enabledModels` | `getSelectableModels()`, `toCanonicalModelId()` |
| `./session` | Work with session state, tool activation, side runs, and session capabilities | `getActiveBranchEntries()`, `createSessionNameTracker()`, `createSessionStateRegistry()`, `setToolsActive()`, `runSideRun()`, `runWaitingUi()`, session capability and child Web tool helpers |
| `./debug` | Record Debug events for `supi-debug` | `recordDebugEvent()`, `startDebugTimer()`, `subscribeDebugEvents()`, `getDebugEvents()`, `redactDebugData()` |
| `./project` | Find project roots and walk a project | `findProjectRoot()`, `walkProject()`, known-root helpers |
| `./path` | Convert between files, URIs, and tool paths | `fileToUri()`, `uriToFile()`, `resolveToolPath()`, `stripToolPathPrefix()` |
| `./git` | Run Git child processes safely | `sanitizedGitEnv()`, `expectedGitExitOutput()` |
| `./spill` | Write full tool output to a temporary file, or keep its head and name the `read` offset of the rest | `writeSpillFile()`, `truncateHeadToSpill()`, `readContinuation()` |
| `./bash-timeout` | Give `bash` calls without `timeout` a default timeout | `registerBashTimeoutGuard()`, `loadBashTimeoutConfig()`, `BASH_TIMEOUT_DEFAULTS` |
| `./retired-packages` | Warn when a retired SuPi package is still installed | `warnRetiredPackages()`, `findRetiredPackageDeclarations()` |
| `./input` | Share one Pi editor between the optional input frame and prompt suggestions | `registerInputFrame()`, `registerInputSuggestions()` |
| `./footer-registry` | Show text in the SuPi footer, with a status-line fallback | `footerContributions`, `createFooterStatus()`, `FOOTER_INVALIDATE_EVENT` |
| `./terminal` | Set terminal titles and signal waiting or done | `formatTitle()`, `signalWaiting()`, `signalDone()`, `signalBell()`, `detectTerminalHost()` |
| `./status-spinner` | Show an animated status while work runs | `StatusSpinner` |
| `./renderer-capture` | Draw a Pi tool row from supplied arguments, results and renderers without executing the tool | `captureToolRow()`, `CaptureInput`, `CaptureResult` |
| `./running-preview` | Read the simulated elapsed time from Pi row state and report whether the renderer used it | `RUNNING_PREVIEW`, `RunningPreviewState` |
| `./spinner-frames` | Use the shared spinner frames | `BRAILLE_SPINNER_FRAMES`, `SPINNER_INTERVAL_MS` |
| `./tui` | Render terminal lists and action menus in the SuPi style | `formatTuiTitleLine()`, `renderSelectableRow()`, `renderDescriptionViewport()`, `renderTuiHintLine()`, `createSelectListMenu()` |
| `./report` | Render themed text reports | `formatReportTitle()`, `formatSectionHeader()`, `formatKeyValueLine()`, `formatColumns()`, `wrapReportText()`, `clampReportWidth()` |
| `./evidence-badge` | Show how much of the evidence a result contains | `formatEvidenceBadge()` |

The JSDoc in each entry file under [`src/`](src/) is the reference for parameters and return values.

## Contracts

### Config

SuPi config is JSON with one section per package:

- global: `<agent-dir>/supi/config.json`
- project: `.pi/supi/config.json`

`<agent-dir>` is Pi's agent directory from `getAgentDir()`, evaluated on each config read and write: `~/.pi/agent` by default, or the directory from `PI_CODING_AGENT_DIR` or `pi --agent-dir`. SuPi uses only the active path and does not fall back to, copy, or merge `~/.pi/agent/supi/config.json` when a custom directory is active. The [root README](../../README.md#global-config-file) describes the migration notice.

Declare each section once with `defineSupiConfigSection({ section, defaults, trustExemptKeys })`. `loadSupiConfig(spec, cwd, trust)` merges `defaults <- global <- project`. The merge is shallow per section: a project value for a nested object replaces the global object. `removeSupiConfigKey()` deletes a key, so the value is inherited again.

Project values are trust-gated ([ADR 0028](../../docs/adr/0028-supi-project-config-trust.md)). A project counts as trusted when Pi trusts it and either has Pi resources such as `.pi/settings.json` or has a saved `/trust` decision; Pi trusts a project with only `.pi/supi/` without asking. Every read that can apply project values takes a `SupiProjectTrust` from `supiProjectTrust(ctx)`, `supiProjectTrustOf(ctx, cwd)`, `supiProjectTrustFor(cwd, piTrusted)`, or `UNTRUSTED_SUPI_PROJECT` (`fixedSupiProjectTrust()` carries an already resolved decision), so the compiler rejects a read without a trust decision. In an untrusted project, only the section's `trustExemptKeys` apply, and `disableOnlyKeys` apply only when they turn a tool off. `notifyIgnoredSupiProjectSettings(ctx)` warns once per session about ignored keys of every declared section, and `defineConfigSettings()` marks them in `/supi-settings`. `readStoredSupiConfigSection()` returns stored values for settings screens, or for a consumer that applies them only after its own trust check.

### Settings

`registerSettings(pi, module)` adds a page to `/supi-settings` from [`@mrclrchtr/supi-settings`](../supi-settings/README.md). Call it in the extension factory. A module has asynchronous `read()` and `apply()` methods and owns its persistence; the settings screen owns the display. `defineConfigSettings()` builds such a module for a fixed config section from field descriptors (`boolean`, `enum`, `number`, `string`, `stringList`, `modelPicker`, `custom`). It shows where each value comes from (project, global, or default) and deletes the scoped key when the user resets a value.

### Model requests

`completeModelRequest()` and `completeSimpleModelRequest()` send one request through Pi's model registry. Pi resolves auth, the environment, and the endpoint; you cannot pass `apiKey`, `env`, or `sessionId`.

- Both helpers require a stable `affinityScope`, such as the feature name. Do not put prompt, turn, or retry data in it. The request identity is a hash of the session, the scope, and the model.
- Requests are one-shot: `disableContinuation` defaults to `true`, so providers keep no continuation state. Pass `false` only for a real follow-up turn.
- For OpenCode models, the helpers add the OpenCode session and client headers when the caller does not set them.
- `completeSimpleModelRequest()` uses provider-neutral options, and Pi sets the output limit from the model. `completeModelRequest()` uses API-specific options and sends no output limit when you do not set `maxTokens`.
- The helpers do not retry or validate. `callWithJsonResponse()` retries a request, extracts the JSON, and validates it with a TypeBox schema.

### Debug events

Producers record events with `recordDebugEvent()`; [`supi-debug`](../supi-debug/README.md) decides about retention and display. When Debug is off, recording does nothing and `startDebugTimer()` is a no-op. Pass a factory to `finish()` so that event data is built only when Debug is on.

## Example

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  defineSupiConfigSection,
  loadSupiConfig,
  notifyIgnoredSupiProjectSettings,
  supiProjectTrust,
} from "@mrclrchtr/supi-core/config";
import { wrapExtensionContext } from "@mrclrchtr/supi-core/context";
import { defineConfigSettings, registerSettings } from "@mrclrchtr/supi-core/settings";

const defaults = { enabled: true };
// `enabled` only turns the extension off, so a project may set it without trust.
const CONFIG = defineSupiConfigSection({
  section: "my-extension",
  defaults,
  trustExemptKeys: ["enabled"],
});

export default function myExtension(pi: ExtensionAPI) {
  registerSettings(
    pi,
    defineConfigSettings({
      id: "my-extension",
      label: "My Extension",
      section: "my-extension",
      defaults,
      fields: [{ kind: "boolean", key: "enabled", label: "Enabled" }],
    }),
  );

  pi.on("session_start", (_event, ctx) => notifyIgnoredSupiProjectSettings(ctx));

  pi.on("before_agent_start", (_event, ctx) => {
    const config = loadSupiConfig(CONFIG, ctx.cwd, supiProjectTrust(ctx));
    if (!config.enabled) return;
    const text = wrapExtensionContext("my-extension", "Project notes …");
    // Send `text` to the model, for example as a custom message.
  });
}
```

## Context cost

The library adds no model-visible text by itself. It adds text only through the extension that calls it, and that cost shows in the extension's README. One example: `registerBashTimeoutGuard()` adds one usage rule of about 20 tokens to `bash`; `supi-extras` and Agent Runs register it.
