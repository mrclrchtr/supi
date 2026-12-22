# Package READMEs

Structure and wording rules for a SuPi package `README.md`: section order, the At a glance block, the Context cost table, and token estimates. `scripts/__tests__/readme-context-cost.test.mjs` checks the block shapes and the rounding; `pnpm test:policy:ai` runs it. To rewrite a whole README from verified evidence, the maintainer runs `/skill:update-package-readme`, which follows these rules.

## Structure and content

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

- **For** says who uses the package and through what: the agent (tools, prompt rules), you (commands, shortcuts, terminal UI), or both. Start with `The agent:`, `You:`, or `You and your agent:` to match the installer’s Agent, Human, or combined labels. The root catalog uses `Agent`, `You`, or `You and the agent`. Describe secondary interactions after the prefix.
- **Context cost** is the every-request number (see [Token estimates](#token-estimates)), or "None", plus the short form of an outside-model cost when there is one.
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

## Token estimates

Report cost as tokens = characters ÷ 4, rounded to the nearest 50 (`~1,050 tokens`), or to the nearest 10 below 100 (`~20 tokens`). The same rounding everywhere lets readers compare packages, and it matches the method stated in the root README's Context cost section. For bundled skill invocations, keep the published estimate if it differs from the measured cost by at most 60 tokens (rounding and local path length; see `scripts/__tests__/readme-context-cost.test.mjs`). For other estimates, keep it if the difference is less than 10%. When availability depends on the environment (a CLI on `PATH`, credentials), state the condition instead of a second number per environment. Do not add dates or version stamps.
