---
name: update-package-readme
description: Update one SuPi package README, its context-cost facts, and the direct user-facing Markdown claims about that package from installed Pi docs and verified package evidence.
disable-model-invocation: true
metadata:
  internal: true
---

# Update one package README

```text
/skill:update-package-readme packages/supi-debug
```

The goal is a README that lets a reader decide quickly whether to install the package, what it adds to their agent's context, and how to use it. Users told us that SuPi has many moving parts and that they cannot estimate the token cost of a package; the README is where that question gets a concrete answer.

## Subject and edit boundary

Take exactly one package directory from the arguments: an optional leading `@`, then `packages/supi-*` with a `package.json` and a `README.md`. Ask for a valid path when the argument is missing or ambiguous.

You may edit:

- the selected package's `README.md`
- current user-facing Markdown that makes a direct claim about the package: a sentence, list item, table row, install example, or link that names it and describes its purpose, status, installation, cost, or behavior. This always includes the package's rows in the root `README.md` (Context cost table, package catalog, feature list).

Find direct claims by searching repository Markdown for the directory name, the npm name, and the README link. ADRs, changelogs, ops reports, and other dated records are historical: report a stale claim there, do not edit it.

## Sources of truth

| Fact | Authority |
|---|---|
| Pi behavior, install and package mechanics | Installed Pi docs in this worktree: `node_modules/@earendil-works/pi-coding-agent/` (`README.md`, `docs/index.md`, then the docs that match the package's surfaces). Do not use the Pi docs path from the system prompt; it belongs to another Pi installation and can be a different version. |
| Status, preset, labels (Beta, DevTool, Opt-in, Agent/Human, Recommended, removal-only) | `packages/supi-installer/src/catalog.mjs` |
| Install surfaces, bundled packages, public exports | `package.json` (`exports`, `pi`, `dependencies`, `bundledDependencies`); `docs/conventions/package-layout.md` for what each entry point means |
| Behavior, limits, failure modes | Source and tests |
| Defaults | Config defaults and tool specs in source (`*_DEFAULTS`, `defaultActive`). Not `.pi/supi/config.json`: this repo's config turns on opt-in tools such as `context_report`, `cache_forensics`, and `tui_render`, so anything observed in this repo can be more than a user gets by default. |
| Maintenance constraints | Package `CLAUDE.md` / `AGENTS.md` (not runtime behavior) |

Existing README text is a claim to verify, never evidence. Resolve conflicts before editing; ask the user when a conflict changes installation, status, scope, or a public contract. Omit an unsupported optional detail and list it in the report.

Document only what a user can reach. Unfinished work is kept off `main`'s user surfaces on purpose (unregistered, unexported, absent from READMEs), so a tool, command, or setting that exists in source but is not registered or exported does not belong in the README.

## Workflow

### 1. Read the Pi docs that apply

Read the installed `README.md` and `docs/index.md`. Then scan the package's manifest, exports, and extension entry point to see which Pi surfaces it uses, and read only the matching docs: `docs/packages.md` for installation, `docs/extensions.md` for extensions, `docs/skills.md`, `docs/prompt-templates.md`, `docs/themes.md`, `docs/tui.md` / `docs/keybindings.md` for interactive UI, `docs/sdk.md` for libraries that drive Pi programmatically. Follow a link only when it defines an API or convention the package uses.

### 2. Build an evidence map

Keep it in your working notes, not in a repository file. One entry per fact: the verified fact, its source path, and the README action (keep, add, change, remove, or evidence only). Cover:

- role: Pi extension, resource-only extension, public library, internal library bundled by another package, test utility, or mixed
- installation methods and status (from the catalog)
- every registered tool, command, shortcut, setting, resource, and public export, with defaults and how a setting-gated tool is switched (`setToolsActive` causes; see `docs/conventions/tool-architecture.md` § Setting-gated tools)
- limits, mode restrictions (TUI-only, trusted projects), persistence, supported file types, required binaries, services, and credentials
- privacy, security, filesystem, Git, process, and sandbox boundaries
- context cost (step 3)
- stale, misleading, or unsupported claims in the current README and in direct claims elsewhere

Implementation details verify behavior; they do not earn a place in the README by themselves (see step 4).

### 3. Measure the context cost

Account for every channel through which the package costs tokens. `docs/pi/context-architecture.md` § 1 explains which channels the model sees; Tool `details`, `appendEntry` data, and display-only renderers are free.

| Channel | What to look for | How to measure |
|---|---|---|
| Every request: tool declarations | Each tool active by default: description, parameter schema, `promptSnippet`, `promptGuidelines` | `scripts/prompt-cost.mjs` (below) |
| Every request: prompt text | `before_agent_start` handlers that change `systemPromptOptions` (`sections`, `toolGuidelines`, `toolSnippets`) or return a `systemPrompt`; `declarePromptSection` | Length of the added strings; `context_report` lists extension sections by owner |
| Opt-in | Tools with `defaultActive: false` or a setting that defaults to off | Same as above; name the setting |
| Once per session, on events, or per command | Injected custom messages (`pi.sendMessage`, a `message` from `before_agent_start`), such as Code Intelligence's first-turn overview, background-run notices, or a command report whose `content` enters the conversation (`display: true` does not make it display-only) | String lengths and caps in source; `scripts/render-overview.mjs --stats-only` for the overview |
| Per call | Tool result size: inline budget, truncation, spill to temporary files | Constants and tests in source |
| Model calls outside the conversation | Child sessions, auxiliary model requests (`@mrclrchtr/supi-core/llm`), external agents; also the package's tools offered to Agent or Reviewer child sessions | Source: when they run, which model, how many requests, input size |
| Reductions | Features that remove tools, skills, or prompt text | Source |
| None | UI-only commands, renderers, footers, settings | Source shows no model-visible output |

Measure tool declarations with the report script. It loads the extensions of this worktree like a session; a large budget flag isolates it from your user-level settings and extensions:

```bash
node scripts/prompt-cost.mjs --json --max-declaration-chars 1000000 > /tmp/prompt-cost.json
jq -r '.tools[] | [.name, .source, .total] | @tsv' /tmp/prompt-cost.json
```

`total` is the per-request characters of one tool. Know its limits:

- It still reads this repo's project config, so opt-in tools appear; classify them with the spec and the settings defaults.
- Tools that need the interactive TUI (for example `ask_user`) and tools that wait for an external CLI can be absent. Measure those with `context_report` or from their spec.
- `source` names the package that loaded the tool. A tool from a bundled package can appear under the bundler; `declareToolOwner(...)` next to `registerTool` names the real owner. Tools shared by several packages (for example `agent_result` and `agent_cancel`) count once; say which packages share them.
- It does not run `before_agent_start`, so extension prompt text is missing from it.

When the `context_report` tool is available in your session, call it with `mode: "full"` as a cross-check. It attributes tools, rules, and prompt sections to their owner package and shows each tool's activation cause. Its tokens are calibrated to the current model; divide by `calibrationFactor` to compare with characters ÷ 4.

Report cost as tokens = characters ÷ 4, rounded to the nearest 50 (`~1,050 tokens`), or to the nearest 10 below 100 (`~20 tokens`). The same rounding everywhere lets readers compare packages, and it matches the method stated under the root README's Context cost table. When availability depends on the environment (a CLI on `PATH`, credentials), state the condition instead of a second number per environment. Do not add dates or version stamps.

### 4. Write the README

Write for the package's audience: end users for extensions, API consumers for public libraries, maintainers or developers for internal packages and test utilities. Keep a detail only if it helps that reader install, use, configure, or troubleshoot the package, decide whether to install it, or understand its limits and risks. Leave contributor setup (local `pi install ./packages/...`, source file lists, development probes) to contributor docs. Do not copy tool parameter or output schemas into an extension README: the model gets them from the tool declaration (`describeTool()` in codemode), and users never read them. Name what a tool returns in one sentence instead. Library READMEs keep the types and contracts of their public API.

Use the sections that fit, in this order:

1. Title and a one-sentence summary of the practical outcome
2. Install: `pi install npm:@mrclrchtr/<package>` and `/reload` for an installable Pi package; the package-manager command for a public library; a clear "bundled by X, not installed directly" note for internal libraries
3. What it adds, usage, and examples
4. Context cost (extensions only; see below)
5. Configuration and settings, with defaults
6. Requirements, limits, privacy, and security
7. Public API and examples (libraries)

The **Context cost** section uses the same shape in every package, so readers can compare packages at a glance:

```markdown
## Context cost

<One sentence: what kind of cost this package has.> The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~N tokens for `tool_a` and `tool_b` (or: None) |
| Opt-in | ~N tokens for `tool_c`; turn it on with **Setting label** (`section.key`) |
| When used | Result limits per call, command reports, first-turn messages |
| Outside your conversation | Model calls that the provider bills but that do not fill your context |

To reduce the cost, <settings, `/supi-capabilities`, or other controls>.
```

Keep the row labels and their order. Leave out a row that would say "None", except **Every request**. Keep each cell to one or two sentences; details belong in the sections they summarize. A package that adds nothing at all replaces the table with one sentence that says so, plus the reduce line if it can lower other packages' cost.

Style:

- Write only verified claims, in ASD-STE100 Simplified Technical English and the repository's voice.
- Describe what users can do and see; mention internals or Pi rendering details only when they help complete a task.
- Name only reachable tools, commands, shortcuts, settings, and exports.
- State important defaults, requirements, limits, privacy rules, and security boundaries directly.
- Keep accurate banners, screenshots, links, and examples. Remove stale lists, boilerplate, duplicate explanations, and marketing claims.

### 5. Update direct claims

Update the package's row in the root README Context cost table from step 3: every-request estimate, opt-in additions, and outside-model calls, in the same words and numbers as the package README. If the row is missing, add it in order of every-request cost. Then fix each other current claim that conflicts with the evidence map. Change only the claim about the selected package; keep unrelated prose unchanged.

### 6. Validate

1. Re-read every changed document against the evidence map, and check each paragraph and list item for audience relevance.
2. Check that the README's Context cost section and the root table row state the same numbers.
3. Check headings, code fences, relative links, image links, and named source paths.
4. Run `git diff --check`, then inspect the complete diff and `git status`: only documentation about the selected package changed, and pre-existing changes remain intact.

Documentation-only changes need no code test suite.

## Report

Reply with:

1. the package and its verified role and status
2. the key evidence sources
3. the context cost found, per channel
4. each document changed and the main change
5. validation performed
6. open questions, ambiguities, and stale historical claims left unchanged
7. a commit-type hint: user-visible documentation ships with the package, so commit it as `fix(<scope>)` (or `feat` for a newly documented capability), per `docs/conventions/release-preparation.md`
