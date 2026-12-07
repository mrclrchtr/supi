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

Report cost as tokens = characters ÷ 4, rounded to the nearest 50 (`~1,050 tokens`), or to the nearest 10 below 100 (`~20 tokens`). The same rounding everywhere lets readers compare packages, and it matches the method stated in the root README's Context cost section. Keep a published number when your measurement differs from it by less than 10%; a number that moves between runs for rounding reasons tells the reader nothing. When availability depends on the environment (a CLI on `PATH`, credentials), state the condition instead of a second number per environment. Do not add dates or version stamps.

### 4. Write the README

Write for the package's audience: end users for extensions, API consumers for public libraries, maintainers or developers for internal packages and test utilities. Keep a detail only if it helps that reader install, use, configure, or troubleshoot the package, decide whether to install it, or understand its limits and risks. Leave contributor setup (local `pi install ./packages/...`, source file lists, development probes) to contributor docs. Do not copy tool parameter or output schemas into an extension README: the model gets them from the tool declaration (`describeTool()` in codemode), and users never read them. Name what a tool returns in one sentence instead.

Use the sections that fit, in this order:

1. Title and summary
2. At a glance (extensions)
3. A demo GIF or screenshot, when the package has one that shows its purpose (see below)
4. Install: `pi install npm:@mrclrchtr/<package>`, `/reload`, and `-l` for a project-only install, for an installable Pi package (no other install variants, such as `pi -e`); the package-manager command for a public library; a clear "bundled by X, not installed directly" note for internal libraries
5. Usage: what you or the agent can do, with example requests, commands, and screenshots
6. Settings, with defaults
7. Context cost (extensions)
8. Requirements, limits, privacy, and security
9. Troubleshooting
10. For extension authors (extensions that export `./api`; see below)

A library README replaces 5 to 10 with its public API: entry points, contracts, and examples.

**Title and summary.** The title names the package and its purpose (`# @mrclrchtr/supi-web — Web Fetch, Search, and Context7 for Pi`), not the npm name alone. The summary is one or two sentences about the outcome for the user: what they or their agent can do with the package that they could not do before. Name the mechanism only when the user knows it by that name.

- Weak: "Advisory ghost-text prompt suggestions for the Pi coding agent."
- Better: "Suggests your next prompt as ghost text in the editor after each agent run, so you can accept it with one key."

**At a glance.** Directly below the summary, before Install, so the decision facts are on the first screen:

```markdown
| | |
|---|---|
| For | The agent: 4 tools. You: a **Web** page in `/supi-settings`. |
| Context cost | ~1,000 tokens in every request ([details](#context-cost)) |
| Needs | Optional: `bx` for web search, a Context7 API key for higher limits |
| Status | Recommended release stack |
```

- **For** says who uses the package and through what: the agent (tools, prompt rules), you (commands, shortcuts, terminal UI), or both. It matches the Agent/Human labels in the catalog.
- **Context cost** is the every-request number from step 3, or "None", plus the short form of an outside-model cost when there is one.
- **Needs** lists binaries, services, credentials, or other SuPi packages, and marks optional ones. Use "Nothing" when the package works alone.
- **Status** comes from the catalog: Recommended release stack, Beta, DevTool, or opt-in.

**Leave out.** These items take space on the way to what the user needs:

- Limits that bind the model, not the user: schema bounds such as "titles can contain 120 characters" or "a form contains 1-10 questions". Keep a limit only when the user meets it.
- Internals that the user cannot act on, such as the execution mode of a tool, which editor component a form reuses, or the exact size of a UI element.
- A "How it works" section that repeats the summary and the feature list. Keep it only when the steps tell the user something new.
- Sentences that apply to every Pi extension, such as "this package runs with your user permissions; review the source before installation". The root README says it once.
- "Source" and "Source layout" sections and other file lists for contributors.

**Shared mechanisms.** A mechanism that works the same way in several packages is explained once in the root README. The package README says in one or two sentences what it is and what to enter for this package, and links to the explanation. Today this applies to tool guidance overrides (`promptSurface`): a package whose tool calls `resolveToolPromptSurface` gets this hint under Settings, with its config section and tool name:

```markdown
**Model guidance.** You can change the description and usage rules that the model gets for `ask_user`, for example to add a rule of your team. Use the config section `ask-user` and the tool name `ask_user`; see [Change the guidance for a tool](../../README.md#change-the-guidance-for-a-tool).
```

Keep the list of supported tools in that root section current when a package gains or loses the mechanism.

**Demo.** A picture shows what a package with a visible UI does faster than text. Put the one image that shows the main use directly after At a glance, and keep further screenshots in Usage. Use only images that exist; do not create or request one.

**For extension authors.** An end user does not need the `./api` export, so it stays out of the user's path. It is a published contract, so it stays documented: one short last section with what the API is for, the import subpath, the main exports, and a link to the entry file, whose JSDoc is the reference. Keep at most one short example.

**Context cost.** The detail behind the At a glance line. It uses the same shape in every package, so readers can compare packages:

```markdown
## Context cost

<One sentence: what kind of cost this package has.> The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~N tokens for `tool_a` and `tool_b` (or: None) |
| Opt-in | ~N tokens for `tool_c`, after you turn on **Setting label** |
| When used | The most that one tool call or command adds to the conversation |
| Outside your conversation | Model requests that the provider bills but that do not fill your context |

To reduce the cost, <settings, `/supi-capabilities`, or other controls>.
```

Keep the row labels and their order. Leave out a row that would say "None", except **Every request**. Each cell is one sentence a user can act on:

- Name settings by their label in `/supi-settings`; config keys belong in the Settings section.
- **When used** states what a normal call adds, in plain words ("one form adds your answers as text, normally a few hundred tokens"). Add the upper bound only when calls reach it and the package enforces it ("one page fetch adds at most 15,000 characters; longer pages go to a temporary file"). Pi's general result limit (2,000 lines or 50 KB) applies to every tool and tells the reader nothing. The full list of limits belongs in the limits section.
- **Outside your conversation** lists only model requests: when they run and how large they are. Leave out implementation facts, such as which tools a child session declares.

A package that adds nothing at all replaces the table with one sentence that says so, plus the reduce line if it can lower other packages' cost.

Style:

- Write only verified claims, in ASD-STE100 Simplified Technical English and the repository's voice.
- Describe what users can do and see; mention internals or Pi rendering details only when they help complete a task.
- Name only reachable tools, commands, shortcuts, settings, and exports.
- State important defaults, requirements, limits, privacy rules, and security boundaries directly.
- Keep accurate banners, screenshots, links, and examples. Remove stale lists, boilerplate, duplicate explanations, and marketing claims.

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
6. open questions, ambiguities, and stale historical claims left unchanged
7. a commit-type hint: user-visible documentation ships with the package, so commit it as `fix(<scope>)` (or `feat` for a newly documented capability), per `docs/conventions/release-preparation.md`
