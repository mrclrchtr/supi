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

The goal is a README whose first screen tells a reader what the package is for, who uses it, what it costs, and what it needs, so they can decide whether to install it. Everything after that helps them use it. Users told us that SuPi has many moving parts, that the benefit of a package is hard to see, and that they cannot estimate its token cost; the README is where those questions get a concrete answer.

## Subject and edit boundary

Take exactly one package directory from the arguments: an optional leading `@`, then `packages/supi-*` with a `package.json` and a `README.md`. Ask for a valid path when the argument is missing or ambiguous.

You may edit:

- the selected package's `README.md`
- current user-facing Markdown that makes a direct claim about the package: a sentence, list item, table row, install example, or link that names it and describes its purpose, status, installation, cost, or behavior. This always includes the package's row in the root `README.md` package catalog and its entry in the feature list.

Find direct claims by searching repository Markdown for the directory name, the npm name, and the README link. ADRs, changelogs, ops reports, and other dated records are historical: report a stale claim there, do not edit it.

## Sources of truth

| Fact | Authority |
|---|---|
| Pi behavior, install and package mechanics | Installed Pi docs in this worktree: `node_modules/@earendil-works/pi-coding-agent/` (`README.md`, then `node_modules/@earendil-works/pi-coding-agent/docs/index.md` and the docs that match the package's surfaces). Do not use the Pi docs path from the system prompt; it belongs to another Pi installation and can be a different version. |
| Status, preset, labels (Beta, DevTool, Opt-in, Agent/Human, Recommended, removal-only) | `packages/supi-installer/src/catalog.mjs` |
| Install surfaces, bundled packages, public exports | `package.json` (`exports`, `pi`, `dependencies`, `bundledDependencies`); `docs/conventions/package-layout.md` for what each entry point means |
| Behavior, limits, failure modes | Source and tests |
| Defaults | Config defaults and tool specs in source (`*_DEFAULTS`, `defaultActive`). Not `.pi/supi/config.json`: this repo's config turns on opt-in tools such as `context_report`, `cache_forensics`, and `tui_render`, so anything observed in this repo can be more than a user gets by default. |
| Maintenance constraints | Package `CLAUDE.md` / `AGENTS.md` (not runtime behavior) |

Existing README text is a claim to verify, never evidence. Resolve conflicts before editing; ask the user when a conflict changes installation, status, scope, or a public contract. Omit an unsupported optional detail and list it in the report.

Document only what a user can reach. Unfinished work is kept off `main`'s user surfaces on purpose (unregistered, unexported, absent from READMEs), so a tool, command, or setting that exists in source but is not registered or exported does not belong in the README.

## Workflow

### 1. Read the Pi docs that apply

Scan the package's manifest, exports, and extension entry point to see which Pi surfaces it uses. Then look up in the installed docs (`node_modules/@earendil-works/pi-coding-agent/docs/`) what you need to write or check a claim; its `index.md` lists them. Search a document for the topic instead of reading it whole: `packages.md` for installation, `extensions.md` for extensions, `skills.md`, `prompt-templates.md`, `themes.md`, `tui.md` / `keybindings.md` for interactive UI, `sdk.md` for libraries that drive Pi programmatically. Follow a link only when it defines an API or convention the package uses.

### 2. Build an evidence map

Keep it in your working notes, not in a repository file. One entry per fact: the verified fact, its source path, and the README action (keep, add, change, remove, or evidence only). Cover:

- role: Pi extension, resource-only extension, public library, internal library bundled by another package, test utility, or mixed
- installation methods and status (from the catalog)
- every registered tool, command, shortcut, setting, resource, and public export, with defaults and how a setting-gated tool is switched (`setToolsActive` causes; see `docs/conventions/tool-architecture.md` § Setting-gated tools)
- limits, mode restrictions (TUI-only, trusted projects), persistence, supported file types, required binaries, services, and credentials
- privacy, security, filesystem, Git, process, and sandbox boundaries
- visual coverage: compare each user-visible workflow with the available screenshots and GIFs. Inspect the images and GIF frames, including paths, footer data, and startup output. Note missing or outdated views and any personal data without repeating it. Recommend the smallest set of visuals that covers the main workflows; leave capture and replacement to a separate task.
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

Measure tool declarations with the report script. It loads the extensions of this worktree like a session; a large budget flag isolates it from your user-level settings and extensions. `--tui` registers TUI-only tools such as `ask_user`, and `--settle-ms` waits for tools that register after a startup check, such as `consulting_run`:

```bash
node scripts/prompt-cost.mjs --json --tui --settle-ms 10000 --max-declaration-chars 1000000 > /tmp/prompt-cost.json
jq -r '.tools[] | [.name, .source, .total] | @tsv' /tmp/prompt-cost.json
```

Measure a skill with `node scripts/prompt-cost.mjs --skill <skill-dir>`: `catalog` is its every-request entry in the skill list, `invocation` is what `/skill:name` adds to the conversation.

`total` is the per-request characters of one tool. Know its limits:

- It still reads this repo's project config, so opt-in tools appear; classify them with the spec and the settings defaults.
- A tool whose requirement this machine lacks (a CLI on `PATH`, credentials) stays absent. Count the characters of the same fields from source for it: the JSON parameter schema, the description, `promptSnippet`, and `promptGuidelines`. `context_report` is a cross-check, not the source of the number, because its calibration changes with the model.
- `source` names the package that loaded the tool. A tool from a bundled package can appear under the bundler; `declareToolOwner(...)` next to `registerTool` names the real owner. Tools shared by several packages (for example `agent_result` and `agent_cancel`) count once; say which packages share them.
- It does not run `before_agent_start`, so extension prompt text is missing from it.

When the `context_report` tool is available in your session, call it with `mode: "full"` as a cross-check. It attributes tools, rules, and prompt sections to their owner package and shows each tool's activation cause. Its tokens are calibrated to the current model; divide by `calibrationFactor` to compare with characters ÷ 4.

Round the estimates as [Token estimates](../../../docs/conventions/package-readme.md#token-estimates) states.

### 4. Write the README

Follow [`docs/conventions/package-readme.md`](../../../docs/conventions/package-readme.md): section order, At a glance, Context cost table, and what to leave out. Use the evidence map from step 2 and the costs from step 3.

### 5. Update direct claims

Update the package's row in the root README package catalog. Each row answers the same questions as the package's At a glance block, with the same facts and numbers:

- **What it is for:** the outcome for the user, in one sentence, like the package summary
- **For:** Agent, You, or both
- **Every request:** the every-request estimate, then opt-in additions or outside-model requests in short form

If the row is missing, add it to the group that matches its catalog status. When an every-request number of a Recommended package changes, recompute the release-stack total in the catalog intro and in the Context cost section. The totals are orientation values: round the stack total to the nearest 500 and the Claude value (total × 1.6) to the nearest 1,000, and edit them only when the rounded value changes. Then fix each other current claim that conflicts with the evidence map. Change only the claim about the selected package; keep unrelated prose unchanged.

### 6. Validate

1. Read only the first screen of the README: title, summary, and At a glance. A reader who stops there must know what the package is for, who uses it, what it costs, and what it needs. Rewrite it if they would not.
2. Re-read every changed document against the evidence map, and check each paragraph and list item for audience relevance: would a user miss it? Move or remove what they would not.
3. Check that At a glance, the Context cost section, and the root catalog row state the same numbers. `pnpm vitest run scripts/__tests__/readme-context-cost.test.mjs` checks the block shapes, the rounding, and that the package README states each number of its root row; it cannot tell whether a number matches the measurement.
4. Check headings, code fences, relative links, image links, and named source paths.
5. Run `git diff --check`, then inspect the complete diff and `git status`: only documentation about the selected package changed, and pre-existing changes remain intact.

Documentation-only changes need no other code test suite.

## Report

Reply with:

1. the package and its verified role and status
2. the key evidence sources
3. the context cost found, per channel
4. each document changed and the main change
5. validation performed
6. visual gaps, outdated or sensitive assets, and the recommended changes, if any
7. open questions, ambiguities, and stale historical claims left unchanged
8. a commit-type hint: user-visible documentation ships with the package, so commit it as `fix(<scope>)` (or `feat` for a newly documented capability), per `docs/conventions/release-preparation.md`
