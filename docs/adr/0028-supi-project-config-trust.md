---
status: accepted
---

# SuPi project config is a trust-gated project resource

Pi asks for project trust only when a project has Pi resources such as `.pi/settings.json`, `.pi/extensions`, or `.pi/skills`. A project with only `.pi/supi/` is trusted without asking, and `ctx.isProjectTrusted()` returns `true` (upstream declined a matching report for `.pi/agents` in [earendil-works/pi#12023](https://github.com/earendil-works/pi/issues/12023)). A cloned repository could therefore set LSP server commands, Review and Agent bootstrap commands, Consulting directory grants, models, and Agent Profiles that SuPi applied with the user's permissions ([#748](https://github.com/mrclrchtr/supi/issues/748), [#753](https://github.com/mrclrchtr/supi/issues/753)).

We treat everything under `.pi/supi/` as a trust-gated project resource. Its values apply only when `isSupiProjectConfigTrusted()` accepts the project: Pi trusts it, and it either has Pi trust-requiring resources or a saved `/trust` decision for it or an ancestor.

## Decisions

- **Default deny per key.** Each package declares its section with `defineSupiConfigSection({ section, defaults, trustExemptKeys, disableOnlyKeys })` and each `.pi/supi/` directory with `declareSupiProjectResource()`. Only the listed keys apply from an untrusted project; every other key, including keys added later, needs trust. Exempt keys have no security, privacy, or cost impact: display switches and local limits. Tool switches whose tool sends data or adds model requests are disable-only: an untrusted project can turn the tool off, never on.
- **The compiler enforces the decision.** Every read that can apply project values takes a branded `SupiProjectTrust` (`supiProjectTrust(ctx)`, `supiProjectTrustOf(ctx, cwd)`, `supiProjectTrustFor(cwd, piTrusted)`, `UNTRUSTED_SUPI_PROJECT`; `fixedSupiProjectTrust()` carries an already resolved decision). A plain `ctx.isProjectTrusted()` boolean does not type-check. `readStoredSupiConfigSection()` returns unfiltered values for settings screens and consumers that run their own trust check.
- **One notice.** `notifyIgnoredSupiProjectSettings(ctx)` warns once per session, across all packages, naming every ignored `section.key` and `/trust`. `/supi-settings` marks such rows `(project, ignored: not trusted)`.
- **Pi's trust still starts work.** Pi's decision continues to gate whether a runtime starts (for example the LSP runtime); SuPi trust gates which project values it uses.

## Considered Options

- **Gate selected risky keys (denylist):** rejected. Each new risky key must be remembered; VS Code's per-setting `restrictedConfigurations` list had such bypasses ([GHSA-q2f8-hh8x-wpc2](https://github.com/microsoft/vscode/security/advisories/GHSA-q2f8-hh8x-wpc2)).
- **Use `ctx.isProjectTrusted()` alone:** rejected; it is the gap.
- **A lint rule or convention instead of a required parameter:** rejected as weaker than a type error.
- **Ask Pi to register `.pi/supi` as trust-requiring:** not pursued; Pi declined the equivalent for `.pi/agents`.

## Consequences

- In one's own repository with only `.pi/supi/`, project values need one `/trust`. A one-time `--approve` does not apply them.
- The change is breaking and ships in a major release with migration notes in each affected package changelog.
- Tests that rely on project values mark their fixture trusted with `markSupiProjectTrusted()` from `@mrclrchtr/supi-test-utils`.
