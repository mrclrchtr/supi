<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-code-intelligence">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-code-intelligence/assets/social-preview.png" alt="SuPi Code Intelligence" width="100%">
  </a>
</div>

# @mrclrchtr/supi-code-intelligence — Language Servers and Tree-sitter for Pi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers) [![npm downloads](https://img.shields.io/npm/dm/@mrclrchtr/supi-code-intelligence)](https://www.npmjs.com/package/@mrclrchtr/supi-code-intelligence)

The [Pi coding agent](https://github.com/earendil-works/pi) navigates code by symbol instead of by text: it finds definitions, references, implementations, and calls, checks diagnostics, and previews and applies renames and other refactors. Language servers (LSP) supply the semantic facts; bundled Tree-sitter parsers supply syntax and structure without a server.

| | |
|---|---|
| For | The agent: 8 `code_*` tools and a workspace overview in the first turn. You: the `/supi-ci-status` inspector, a language-server status in the footer, and **Code Intelligence** and **LSP** pages in `/supi-settings`. |
| Context cost | ~3,750 tokens in every request, plus a workspace overview of at most 2,000 tokens in the first turn ([details](#context-cost)) |
| Needs | Language-server binaries on `PATH` or in the project's `node_modules/.bin` for semantic features, such as `typescript-language-server` or `rust-analyzer` ([list](#language-support)). Tree-sitter features need nothing. |
| Status | Recommended release stack |

![Agent finding references with code_graph and previewing a rename with code_refactor_plan](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-code-intelligence.gif)

## Install

```bash
pi install npm:@mrclrchtr/supi-code-intelligence
```

Then run `/reload` in Pi, or restart it. Add `-l` to install the package for the current project only.

The package bundles its LSP and Tree-sitter runtimes, but not language-server binaries. Install the servers for your languages yourself; see [Language support](#language-support).

## Usage

You do not need to know the tools. Ask Pi normal coding questions:

- "Map this repository and find the authentication package."
- "Find references and implementations of `PaymentProvider`."
- "Show the calls written inside `executeAskUser`."
- "Find interface declarations under `packages/api`."
- "Refresh the language-server diagnostics for this file."
- "Preview a rename from `oldName` to `newName`. Do not apply it yet."

The agent selects from eight tools:

| Tool | What the agent can do |
|---|---|
| `code_orientation` | See the workspace, or focus on a directory, module, or symbol: projects, files, declared dependencies, and instruction files |
| `code_resolve` | Find a symbol by name or position and get a handle for later calls, or list the declarations of a file |
| `code_inspect` | Look at one source position: syntax, enclosing declaration, type information, definitions, and nearby diagnostics |
| `code_graph` | Find references and implementations of a symbol, or the calls written inside its body |
| `code_find` | Search declarations, imports, exports, and calls in the syntax tree, or search symbols through the language server |
| `code_health` | Get diagnostics and the state of the language servers, and retry servers that failed to start |
| `code_refactor_plan` | Preview a rename, a refactor code action (such as extract), or a source action (such as organize imports) without changing files |
| `code_refactor_apply` | Apply a previewed plan, after checks that the files did not change |

What results tell the agent:

- Results say what kind of evidence they come from and whether it is complete. "No matches" is different from "the language server is not ready" or "the search stopped at a limit".
- A tool does not change to a different method without notice. When the language server is unavailable, semantic queries report that; they do not fall back to text search. For literal or regular-expression search, the agent uses Pi's `grep`.
- Calls from `code_graph` and `code_find` are calls as written in the source, not a semantic call graph.
- In `codemode` scripts, all eight tools return structured data instead of Markdown, so a script can count or filter results.

### Check changed files

At session startup, `code_health` records eligible source paths without opening the files. A directory refresh can then detect files added after that scan, even on the first refresh. Files created during startup may already be in the starting inventory. If that inventory was unavailable, directory checks warn until the session ends because later scans cannot identify all early additions. Reloading Pi or resuming a session starts a new inventory and resets the warning. Check files created before that restart individually.

Even repeated directory refreshes can miss files. Try asking:

> Use `code_health` to check each changed file that still exists at its current path. Tell me which files have confirmed diagnostics, which have errors or warnings, and which you couldn't verify.

Checking a file directly requests live diagnostics. A refresh also retries failed connections and checks for stale module diagnostics. Neither a successful refresh nor an empty list of errors proves that a file was checked. In TypeScript and JavaScript, an import can bring a file into the build even if the project configuration excludes it.

Run the project's typecheck or build to catch broken imports after deletions or renames and errors in unchanged callers.

### Workspace overview

In the first turn of a session, the agent gets a short overview of the workspace: project names, paths, file and directory counts, and declared projects (for example `package.json` workspaces, Cargo, Go, Maven, Python, and CMake projects). It is a hidden message: you do not see it in the transcript, but the model does. It is not repeated when the session branch already contains it. Turn it off with **Overview Enabled** (see [Settings](#settings)).

The overview and `code_orientation` read project files statically. They do not run build tools or project code, with one exception: the [Gradle observation](#consent-gated-gradle-observations), which you must allow.

### Instruction files of subdirectories

When the agent focuses `code_orientation` on a directory, the result includes the `CLAUDE.md` or `AGENTS.md` files on the path from the workspace root to that directory. Files that Pi already loaded, that the session already contains, or that the agent read in full are not repeated. The file names come from **Instruction File Names**. These files are tool output; they do not change Pi's system prompt.

### Refactors

The agent first creates a plan with `code_refactor_plan`. The plan shows every edit and changes no files. Then `code_refactor_apply` applies that plan, but only if the files did not change since the plan was made. A changed file needs a new plan.

- Supported operations are a symbol rename, refactor code actions for a range (`refactor.*`, for example extract), and source actions for a file (`source.*`, for example organize imports). Which actions work depends on the language server; `code_health` lists the kinds each server advertises.
- There is no text-edit fallback when a server does not support an operation.
- A rename can change at most 64 files.
- The plan and apply steps are not a confirmation dialog: the agent can apply a plan without asking you. If a write fails, the tool tries to restore the files it already changed. It does not create a Git commit. Review the diff and run your tests.

### Consent-gated Gradle observations

For a Gradle 9 build, the overview and `code_orientation` can add the project structure that Gradle reports. This runs Gradle, so it needs your permission per project:

- When an interactive session starts in a directory that contains `settings.gradle` or `settings.gradle.kts`, Pi asks while the value is unset. An explicit directory focus queries only that exact directory, never parent or nested builds. Your answer is saved as `code-intelligence.gradleObservation` (`"allow"` or `"deny"`) in the project's `.pi/supi/config.json`. Cancel saves nothing. Without a UI, nothing runs until the value is set. Global values are ignored.
- Allow also needs a trusted project. Pi trusts a project without resources such as `.pi/settings.json` without asking, which is not sufficient: use `/trust` and reload.
- Change the answer in `/supi-settings` → **Code Intelligence** → **Gradle observations** (project scope). Reset asks again at the next eligible start.
- **Risk:** Gradle evaluates settings and plugins. They can run arbitrary code, download distributions and dependencies, write caches, and access files and services outside the project. SuPi runs no build or test tasks, but this is not a sandbox.
- It needs Java 17 to 24 (`JAVA_HOME` or `PATH`) and a Gradle 9 wrapper with a standard distribution URL, or a Gradle 9 installation on `PATH`. Opaque version-manager shims (mise, asdf) do not work; put the installation's `bin` directory on `PATH`. See the [helper notes](gradle-helper/README.md).
- Missing prerequisites, other Gradle versions, failures, and timeouts are reported as such, never as "no projects".

### Status inspector

In the interactive terminal UI, run:

```text
/supi-ci-status
```

![Code Intelligence status inspector](https://raw.githubusercontent.com/mrclrchtr/supi/main/screenshots/supi-ci-status.png)

The inspector shows the language-server routes and their state, diagnostic counts per tracked file, what each server supports, and the active code tools. Opening it starts no servers and requests no diagnostics. Two actions do:

- **Check diagnostics** (`c` or F5): request diagnostics for up to 32 more source files, within 30 seconds. Repeat it to continue with the next files.
- **Refresh health** (`h` or F6): the same check as `code_health`, including a retry of servers that failed to start.

Use `r` to reload the view, Tab and Enter to expand one file, and Escape to close. The inspector follows your Pi keybindings.

The footer shows the server state on the right, for example `λ 2✓ 1⟳ ◫17`: 2 servers ready, 1 starting or indexing, 17 files open in a server. Failed (`✗`), recovering (`↻`), and unavailable (`⊘`) servers appear in warning colors. Outside the terminal UI, ask the agent to run `code_health`.

### See it in action

Select a screenshot to open it at full resolution.

[![Workspace orientation showing package files, manifest details, and relationships][workspace-orientation]][workspace-orientation]

[![Symbol inspection showing syntax, hover information, definition, and diagnostics][symbol-inspection]][symbol-inspection]

[![Relationship graph showing references and direct calls][relationship-graph]][relationship-graph]

[![Code health showing diagnostics and running language servers][code-health]][code-health]

[![Refactor plan previewing a semantic rename without changing files][refactor-plan]][refactor-plan]

## Language support

The table shows the built-in language-server routes and the Tree-sitter (AST) operations. It is not a test of a live server: a route does not guarantee that the server supports hover, references, diagnostics, or refactors. The package starts the configured servers that it finds in the project's `node_modules/.bin` or on `PATH`, only in trusted projects. It does not download or install servers.

| Language | Default LSP command | LSP file extensions | AST file extensions | AST search operations |
|---|---|---|---|---|
| TypeScript / JavaScript | `typescript-language-server` | `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs`, `.cjs` | same | Outline, imports, exports, calls |
| Python | `pyright-langserver` | `.py`, `.pyi` | same | Outline, imports, calls |
| Rust | `rust-analyzer` | `.rs` | same | Outline, imports, calls |
| Go | `gopls` | `.go`, `.mod` | `.go` | Outline, imports, calls |
| C / C++ | `clangd` | `.c`, `.h`, `.cpp`, `.hpp`, `.cc`, `.cxx`, `.hxx`, `.c++`, `.h++` | same | Outline, imports, calls |
| Bash / shell | `bash-language-server` | `.sh`, `.bash`, `.zsh`, `.ksh` | same | Outline, calls |
| HTML | `vscode-html-language-server` | `.html`, `.htm`, `.xhtml` | same | Outline |
| SQL (PostgreSQL) | `postgres-language-server`, only with `postgres-language-server.jsonc` | `.sql` | same | Outline |
| Ruby | `ruby-lsp` | `.rb`, `.erb`, `.gemspec` | `.rb`, `.gemspec` | Outline, calls |
| Java | `jdtls` | `.java` | same | Outline, imports, calls |
| Kotlin | `kotlin-lsp` | `.kt`, `.kts` | same | Outline, calls |
| R | `R` with the `languageserver` package | `.r` | same | Outline, calls |
| LaTeX / BibTeX | `texlab` | `.tex`, `.bib` | `.tex`, `.sty`, `.cls` | Outline, imports |

- **Outline** gives `code_find` the declaration kinds (`definition`, `type`, `interface`, `class`, `method`, `enum`). **Imports** match the written import target, not the resolved file. **Exports** are file-level JS/TS export statements. **Calls** are written call expressions.
- AST search and syntax inspection work without a language server. Symbol handles, references, implementations, and refactors need a ready server.
- Unlisted file types have no built-in route or grammar. A [custom LSP server](../supi-lsp/README.md#custom-server-configuration) adds semantic support, but no AST support.
- The [AST operation matrix](../supi-tree-sitter/README.md#language-support-matrix) and the [LSP route matrix](../supi-lsp/README.md#built-in-route-matrix) have the details and limits per language.

### Reference-server verification

The [language capability baseline](../../docs/conventions/code-language-baseline.md) tests pinned server versions on Linux and macOS. These pins are test combinations, not promises for every installed version.

Pyright, the default Python server, does not support implementation lookup. If you need it, install Basedpyright and configure it yourself; SuPi does not switch to it automatically:

```json
{
  "lsp": {
    "servers": {
      "python": {
        "command": "basedpyright-langserver",
        "args": ["--stdio"]
      }
    }
  }
}
```

Basedpyright uses `basedpyright.*` settings instead of most `python.*` settings and has different diagnostic defaults. See its [server settings reference](https://docs.basedpyright.com/latest/configuration/language-server-settings/).

## Settings

Open `/supi-settings` (from [`supi-settings`](../supi-settings/README.md)) and choose **Code Intelligence** or **LSP**. Without it, edit the config files: `<agent-dir>/supi/config.json` for all projects, `.pi/supi/config.json` for one project ([global config file](../../README.md#global-config-file)). Project values override global values. Project values of `code-intelligence` and `lsp`, including server commands, apply only in a trusted project: Pi trusts it and either asked about it because of resources such as `.pi/settings.json`, or you saved a decision with `/trust`. Otherwise global values apply, `/supi-settings` marks the ignored project values, and Pi warns once per session.

| Setting | Default | Effect |
|---|---|---|
| **Overview Enabled** (`code-intelligence.overviewEnabled`) | `true` | Adds the hidden workspace overview in the first turn. Applies to the next session. |
| **Instruction File Names** (`code-intelligence.instructionFileNames`) | `["CLAUDE.md", "AGENTS.md"]` | File names, in order, that directory orientation looks for |
| **Automatic Exclusions** (`code-intelligence.exclude`) | `[]` | Gitignore-style patterns that automatic navigation, language servers, and broad AST searches skip. Exact file and directory requests still work. Applies after `/reload`. Not an access control. |
| **Gradle Model Permission** (`code-intelligence.gradleObservation`) | unset (ask) | `"allow"` or `"deny"`, project only; see [Gradle observations](#consent-gated-gradle-observations) |
| `code-intelligence.fileAssociations` | `[]` | C/C++ language per path, project only; see [below](#cc-file-associations). No settings UI. |
| **Disabled Servers** (`lsp.servers.<language>.enabled`) | all enabled | Set `false` to turn off a language server. Applies after `/reload`. |

Example `.pi/supi/config.json`:

```json
{
  "code-intelligence": {
    "overviewEnabled": false,
    "exclude": ["generated/**"]
  },
  "lsp": {
    "servers": {
      "python": { "enabled": false }
    }
  }
}
```

Built-in server keys are `typescript`, `python`, `rust`, `go`, `c` (`cpp` is an alias), `ruby`, `java`, `kotlin`, `bash`, `html`, `sql`, `r`, and `latex`. To change a server command or add a server, see the [LSP configuration reference](../supi-lsp/README.md#custom-server-configuration).

### C/C++ file associations

By default, `.h` files are C. To parse some headers as C++, set ordered rules in the project's `.pi/supi/config.json`:

```json
{
  "code-intelligence": {
    "fileAssociations": [
      { "pattern": "vendor/**/*.h", "language": "c" },
      { "pattern": "**/*.h", "language": "cpp" }
    ]
  }
}
```

The first matching rule wins. Patterns are case-sensitive globs over project-relative paths. A rule accepts only `c` or `cpp` and applies only to existing C-family extensions. The rules select the Tree-sitter grammar and the language that the server gets; they do not set compiler flags. At most 64 rules, each pattern at most 512 characters. Invalid rules stop the configuration from loading. Global and untrusted values do not apply. Restart Pi after a change.

## Context cost

The eight tool declarations are in every request, and the workspace overview stays in the conversation after the first turn. The package makes no model requests of its own. The [root README](../../README.md#context-cost) explains how the estimates are made.

| When | Cost |
|---|---|
| Every request | ~3,750 tokens: ~800 for `code_refactor_plan`, ~650 for `code_orientation`, ~600 for `code_graph`, ~500 for `code_resolve`, ~450 for `code_find`, ~300 for `code_health`, ~250 for `code_inspect`, and ~150 for `code_refactor_apply`. The first-turn overview adds a few hundred tokens for most workspaces and at most 2,000. |
| When used | A tool result adds at most 8,000 characters (~2,000 tokens); a longer result goes to a temporary file, and the agent gets a summary, an excerpt, and the file path. A workspace or directory orientation adds at most ~4,000 tokens, plus the instruction files it shows, up to Pi's tool output limit. |

To reduce the cost, turn off **Overview Enabled** in `/supi-settings`, or hide `code_*` tools for one session with `/supi-capabilities` from [`supi-extras`](../supi-extras/README.md).

Agent Runs ([`supi-agent`](../supi-agent/README.md)) and reviews ([`supi-review`](../supi-review/README.md)) give their child sessions six of these tools, without the refactor tools, from their own bundled copy. That cost belongs to those packages.

## Requirements and limits

- **Paths** keep a leading `@`. For example, `@src` and `src` are different directories.
- **Language servers** are local processes that you install. They start only in trusted projects; in an untrusted project, only the Tree-sitter features work.
- **Under Bun**, for example in compiled applications such as Pi-Bolt, Tree-sitter analysis needs a Node.js executable named `node` on `PATH`. Without it, structural analysis reports an installation error; language servers still work.
- **Automatic collection** stays inside the session working directory. Git repositories use tracked and non-ignored untracked files. Symbolic links are recorded, not followed. The inventory keeps at most 10,000 entries, and the first-turn overview stops after 10 seconds. Results say when collection was incomplete.
- **AST search** checks at most 5,000 files within 10 seconds. It skips hidden, dependency, build, and cache directories, paths in `.gitignore`, and **Automatic Exclusions**. A directory that you name explicitly is searched even when it is ignored.
- **Each tool call** has a 60-second deadline.
- **Refactor plans** are kept in memory for the current session only.
- Positions in tool calls use 1-based lines and 1-based UTF-16 columns.

## Privacy and security

- Language servers receive your source files. Review server commands and project configuration before you trust a project.
- Tool results and the hidden overview go to the model and can be saved in the session history. They can contain source text, paths, manifest data, diagnostics, and instruction files. "Hidden" means not shown in the transcript, not hidden from the model.
- Long results, orientation details, and long graph lists are also written to local temporary files. System cleanup can remove them.
- **Automatic Exclusions** and the AST skip rules are not access controls: the agent can still request an excluded file directly.
- Project descriptions from manifests in `code_orientation` results are untrusted content from the repository, not instructions to the agent.

## Troubleshooting

| Problem | Cause and fix |
|---|---|
| Semantic queries report that the language server is unavailable | Install the server for the language (see [Language support](#language-support)), make sure it is a project dependency or on `PATH` in the shell that starts Pi, and run `/reload`. `/supi-ci-status` and `code_health` show the reason. |
| No language server starts in a project | The project is not trusted. Use `/trust`, then `/reload`. |
| Project `lsp` or `code-intelligence` settings are ignored | Pi trusts a project with only `.pi/supi/config.json` without asking. Use `/trust`, then `/reload`. |
| A server failed to start or crashed | Ask the agent to run `code_health` with `refresh`, or press `h` in `/supi-ci-status`. Each refresh retries failed servers once. |
| Structural analysis reports that Node.js is missing | Pi runs under Bun. Install Node.js, make sure `node` is on `PATH`, and restart Pi. |
| An error about `lsp.exclude` | The setting moved. Put the patterns in `code-intelligence.exclude` and remove `lsp.exclude`. |
| No Gradle projects in orientation | Allow **Gradle Model Permission** for the project, trust the project with `/trust`, and check the Java and Gradle requirements in [Gradle observations](#consent-gated-gradle-observations). The result names the missing prerequisite. |
| A changed `.h` association has no effect | Restart Pi. File associations are read once per workspace. |

## For extension authors

The package exports these entry points:

| Export | Use |
|---|---|
| `@mrclrchtr/supi-code-intelligence/api` | Types only: provider contracts, workspace models, targets, health observations, and tool results; see [`src/api.ts`](src/api.ts) |
| `@mrclrchtr/supi-code-intelligence/extension` | The full Pi extension |
| `@mrclrchtr/supi-code-intelligence/headless` | An inspection-only extension for child sessions: `code_resolve`, `code_inspect`, `code_orientation`, `code_graph`, `code_find`, and `code_health`, with no refactor tools, settings, commands, UI, or overview. `createHeadlessInspectionProfile({ knownInstructionPaths })` names instruction files the child already has in its prompt. It is a tool profile, not a filesystem sandbox. |
| `@mrclrchtr/supi-code-intelligence/instruction-files` | `resolveInstructionFileNames()` and `findAncestorInstructionFiles()` |

```ts
import headlessInspectionProfile from "@mrclrchtr/supi-code-intelligence/headless";
```

[workspace-orientation]: https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-code-intelligence/assets/workspace-orientation.png
[symbol-inspection]: https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-code-intelligence/assets/symbol-inspection.png
[relationship-graph]: https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-code-intelligence/assets/relationship-graph.png
[code-health]: https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-code-intelligence/assets/code-health.png
[refactor-plan]: https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-code-intelligence/assets/refactor-plan.png
