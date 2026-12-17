<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-lsp">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-lsp/assets/social-preview.png" alt="SuPi LSP" width="100%">
  </a>
</div>

# @mrclrchtr/supi-lsp — Language Server Runtime for SuPi Code Intelligence

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers)

Starts the language servers for a workspace and turns their answers into hover, definitions, references, symbols, diagnostics, rename plans, and code-action plans that [SuPi Code Intelligence](../supi-code-intelligence/README.md) gives to the agent.

This is an internal library of the code-intelligence stack. It is for two readers:

- **Code Intelligence users** who configure language servers: see [Language-server support](#language-server-support) for the built-in routes, server settings, and path exclusions.
- **Maintainers and API consumers** who call the runtime from code: see [Public API](#public-api).

It has no Pi extension entry point. It registers no tools, commands, or prompt text, so it adds no context cost of its own; the [Code Intelligence README](../supi-code-intelligence/README.md) lists the cost of the `code_*` tools that use it. The language servers are not included: install the servers for your languages yourself.

## Install

Do not install this package in Pi. [`@mrclrchtr/supi-code-intelligence`](https://www.npmjs.com/package/@mrclrchtr/supi-code-intelligence) bundles it and gives the agent its LSP and Tree-sitter tools:

```bash
pi install npm:@mrclrchtr/supi-code-intelligence
```

To use the runtime API from your own code, install the library:

```bash
npm install @mrclrchtr/supi-lsp
```

## Language-server support

SuPi provides 13 built-in server definitions. All are enabled unless `lsp.servers.<key>.enabled` is `false`. Install the language servers yourself; SuPi does not download or install them. A built-in command resolves from the nearest `node_modules/.bin` at or above the route root first, then from `PATH`; project-local native TypeScript uses its own [compiler selection](#typescript-compiler-selection). A configured `command` is never resolved from `node_modules/.bin`; it must be on `PATH` or an absolute path. Code Intelligence starts the runtime only for trusted projects.

### Built-in route matrix

This matrix describes the default routing configuration, not a live test or a guarantee of every semantic feature. File suffixes are matched without case sensitivity. The configuration stores `fileTypes` without the leading dot.

| Language / config key | Default command and arguments | File extensions | Root markers for automatic discovery |
|---|---|---|---|
| TypeScript / JavaScript — `typescript` | Project-local native `tsc --lsp --stdio`, otherwise `typescript-language-server --stdio` | `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs`, `.cjs` | `tsconfig.json`, `jsconfig.json`, `package.json` |
| Python — `python` | `pyright-langserver --stdio` | `.py`, `.pyi` | `pyproject.toml`, `setup.py`, `setup.cfg`, `requirements.txt`, `pyrightconfig.json` |
| Rust — `rust` | `rust-analyzer` | `.rs` | `Cargo.toml` |
| Go — `go` | `gopls serve` | `.go`, `.mod` | `go.mod`, `go.sum` |
| C / C++ — `c` | `clangd --background-index` | `.c`, `.h`, `.cpp`, `.hpp`, `.cc`, `.cxx`, `.hxx`, `.c++`, `.h++` | `compile_commands.json`, `CMakeLists.txt`, `.clangd`, `Makefile` |
| Ruby — `ruby` | `ruby-lsp` | `.rb`, `.erb`, `.gemspec` | `Gemfile`, `.ruby-version` |
| Java — `java` | `jdtls` | `.java` | `pom.xml`, `build.gradle` |
| Kotlin — `kotlin` | `kotlin-lsp --stdio` | `.kt`, `.kts` | `build.gradle.kts`, `pom.xml` |
| Bash / shell — `bash` | `bash-language-server start` | `.sh`, `.bash`, `.zsh`, `.ksh` | None; matching-file scan |
| HTML — `html` | `vscode-html-language-server --stdio` | `.html`, `.htm`, `.xhtml` | `package.json` |
| SQL (PostgreSQL) — `sql` | `postgres-language-server lsp-proxy` | `.sql` | `postgres-language-server.jsonc`, required |
| R — `r` | `R --slave -e 'languageserver::run()'` | `.r` | `DESCRIPTION`, `renv.lock`, `.Rprofile` |
| LaTeX / BibTeX — `latex` | `texlab` | `.tex`, `.bib` | None; matching-file scan |

- Automatic discovery checks installed commands, then root markers or matching files for routes without markers. A route with `requireRootMarker: true` starts only for files inside a directory tree that contains one of its markers, also for exact file requests; elsewhere it reports neither a route nor a missing server. A marker can detect a route without a matching source file. Exact file requests can start compatible routes lazily. Automatic path exclusions still apply to discovery.
- The SQL route uses the [Postgres Language Server](#postgres-language-server) and starts only in projects with a `postgres-language-server.jsonc`.
- `cpp` is a configuration alias for `c`, not a separate server. R also requires the R `languageserver` package. Each route has one default command; SuPi does not try alternative server binaries.
- Root markers are not file routes. For example, `go.sum` can identify a Go project, but `.sum` and `.work` are not built-in Go file types.
- `.mod`, `.erb`, and `.bib` have LSP routes but no bundled AST grammar. The built-in Texlab route excludes `.sty` and `.cls`, although [Tree-sitter supports them](../supi-tree-sitter/README.md#language-support-matrix). Texlab document IDs are `latex` for `.tex` and `bibtex` for `.bib`.
- Unlisted file types have no built-in route. [Custom server configuration](#custom-server-configuration) can add routes or replace commands, arguments, file types, and root markers. This does not add AST support.

Sources: [built-in definitions](src/config/defaults.json), [configuration and suffix matching](src/config/config.ts), and [automatic discovery](src/session/scanner.ts). Regression tests cover [configuration and representative routes](__tests__/unit/config.test.ts) and [discovery](__tests__/unit/scanner.test.ts).

### Semantic feature limits

A configured route is not a ready server. Features depend on the active server, its project state, and its negotiated capabilities. Use `code_health` or `/supi-ci-status` from Code Intelligence to inspect the current state.

| Feature | SuPi support and requirement |
|---|---|
| Hover, definitions, references, implementations, document/workspace symbols | Sent only when the server advertises the corresponding provider; otherwise the result is unavailable with a "does not advertise" reason. Coverage differs by server. |
| Diagnostics | Native pull, the eligible TypeScript request adapter, or ambient push. Push observation alone cannot confirm that a file is clean. See the diagnostic policy below. |
| `rename_symbol` | Requires server rename support and validated text edits; uses `prepareRename` when advertised. |
| `code_action` | Requires a code action of the requested `refactor*` kind for the range that produces validated text edits, directly or by capturing the one edit its command pushes. Names generated by the server appear unchanged in the plan. |
| `source_action` | Requires a code action of the requested `source*` kind for the whole document that produces validated text edits, directly or (for `source.organizeImports` and `source.fixAll`) by capturing the one edit its command pushes. |

The [operation-support model](src/config/operation-support.ts) separates server advertisement from SuPi planning limits. A server can advertise an action that SuPi cannot safely turn into a plan.

A TypeScript server answers `workspace/symbol` from loaded projects only. One pass per TypeScript route opens one source file per project root (up to 96 roots). It starts in the background once the route is ready after startup; shutdown and a route restart abort it. While it runs, the route's `ProjectServerInfo` carries `loadingProjects: true` and `ready` is unchanged; a lifecycle transition is published when the pass starts and when it ends. The opened files stay tracked documents, so diagnostic refreshes include them even in a session that never runs a symbol query. A query that arrives during the pass waits for it, and a query that finds no recorded pass runs one for its scope before it collects. Later queries reuse the pass until the route restarts or a project config changes. A project config change during a pass leaves it unrecorded, and a query that ran that pass is partial. Roots past the limit and a native-server answer at its 256-row limit make the result partial; tsserver has no row limit. A cut answer that provably holds every declaration of the queried name (the server sorts exact names first) carries `metadata.rowLimit.exactNamesComplete: true`, so exact-name target selection stays possible; every row-limited result carries `metadata.rowLimit`. Other servers are warmed only until one row answers the request.

Workspace-symbol scopes select contributing routes and bound query completeness; returned data can still contain out-of-scope rows, which consumers must filter. An automatic-policy exclusion does not make a scoped query partial when both its observed path and physical identity are proven outside every requested scope. In-scope exclusions, aliases that may overlap, unresolved paths, and contributing route failures remain partial. Unscoped queries retain all exclusion evidence. Partial metadata sets `exclusionOnly` when policy exclusions are the only gap, with no route failure or inferred-project coverage gap. Explicitly selected excluded files and directories remain inspectable; when a scoped query returns no row inside any scope, warm-up may open files inside those selected scopes so a server that only indexes opened documents can report them. Automatic path rules and target-uniqueness checks are unchanged.

### Reference-server acceptance

The [Code Intelligence acceptance suite](../supi-code-intelligence/__tests__/acceptance/language-baseline-harness.ts) exercises public tools against real servers for TypeScript, JavaScript, Python, Java, Go, Rust, C, and C++. Its [pinned Linux/macOS configuration](../../scripts/language-baseline/pins.json) is separate from the built-in route matrix. Qualification remains pending until both pinned CI jobs pass. Missing test prerequisites are failures, not skipped passes.

Pyright remains the default Python server, but the audited server lacks implementation lookup. The acceptance suite uses an explicit `lsp.servers.python.command: "basedpyright-langserver"` override with `args: ["--stdio"]`. This does not change existing user configurations or create a fallback. Basedpyright uses its own settings namespace and diagnostic defaults; see the [configuration example](../supi-code-intelligence/README.md#reference-server-verification).

JDTLS acceptance uses a compatible pinned JDK and isolated writable `-data` and `-configuration` directories. Keep test workspaces separate from personal JDTLS state. The [capability baseline](../../docs/conventions/code-language-baseline.md) defines the operation and evidence requirements.

### TypeScript compiler selection

The default TypeScript route prefers a project-local stable native TS7 server. Native launches use the selected package's declared `tsc` Node launcher with `--lsp --stdio`; neither TLS nor a global native executable is required. Legacy compiler launches still require `typescript-language-server` (TLS) on PATH. Nothing is installed automatically.

| Configuration | Launch policy |
|---|---|
| No explicit launch fields | Prefer stable native TS7 as `typescript`, then as `@typescript/native`. Otherwise use legacy `typescript`, or—only if absent—`@typescript/typescript6`. If all are absent, retain TLS's existing lookup. |
| `lsp.servers.typescript.typescriptPackage` | Resolve exactly this installed package name/alias. No arbitrary alias scan, package subpath, URL, or filesystem-path selector. |
| Explicit `command` **or** `args` | Manual launch, including inherited values equal to defaults. No automatic compiler selection or initialization-option injection. |
| Explicit `initializationOptions.tsserver.path` | Use the configured path without automatic compiler selection. |
| Package selector plus any explicit launch field above | Configuration conflict; the failure identifies fields and their configuration origins when available. Remove one side and reload. |

For example, select a compiler installed as `my-ts6` without changing the TLS command:

```json
{ "lsp": { "servers": { "typescript": { "typescriptPackage": "my-ts6" } } } }
```

- Resolve packages using the route root's normal Node package search paths, including hoisted and symlinked packages. A package whose actual identity is `@typescript/typescript6`, including one installed as `typescript` or another alias, resolves `@typescript/old` from the wrapper's dependency graph. Pass the underlying implementation's actual `lib/tsserver.js` through `initializationOptions.tsserver.path`; preserve other initialization options.
- Native-first precedence deliberately replaces canonical-package-first selection: a native `@typescript/native` alias wins over legacy `typescript`. This alias must resolve to the stable native `typescript` package, not legacy TS or the old preview package. Other aliases require `typescriptPackage`.
- A consulted broken symlink, malformed manifest, missing compiler version, unsupported identity/major, or prerelease is an error, not absence. Stable TS7 releases are eligible without a patch allowlist; unknown native majors and preview/nightly packages require manual launch. Do not inspect lower-priority packages after a native winner. Only the winner's launch files are validated, so a legacy loser's missing `tsserver.js` does not block a healthy native alias.
- Never fall back after resolution or startup failure of the selected package. Manual launches receive no automatic initialization-option injection.
- Discovery, missing-server warnings, lazy starts, and recovery use the same policy. Every actual start/retry resolves fresh package files using the active settings snapshot. Installing or repairing a compiler can be followed by explicit health refresh; changing settings requires reload/restart. Healthy clients do not hot-swap.
- `code_health` and `/supi-ci-status` show the `native` or `tsserver` backend and resolved compiler version when known, separately from wrapper version. Manual/legacy-fallback launches have no inferred compiler identity. Missing versions remain unknown. Selection failures identify the package/root and a corrective action.
- Topmost-root collapsing remains unchanged. Mixed nested backends, Windows live qualification, dependency watchers, performance benchmarking, and full TLS/native feature parity are outside this change. Existing legacy TLS support is not deliberately removed.

Focused qualification uses the native TypeScript 7 alias (`@typescript/native`), TLS, ordinary TypeScript 6, and `@typescript/typescript6` backed by `@typescript/old` → TypeScript 6. Exact versions come from the root `package.json` and lockfile; the wrapper's dependency range does not fix its compiler version, so the lockfile does. SuPi retains TS6 for its compiler-API dependency and legacy-server tests. Workspace typechecking and declaration builds use the native TS7 launcher directly to avoid ambiguity between the installed `tsc` binaries.

The required [Linux/macOS CI matrix](../../.github/workflows/ci.yml) keeps [selection/layout tests](__tests__/unit/typescript-launch.test.ts), [real native lifecycle tests](__tests__/integration/workspace-runtime.integration.typescript-native.test.ts), and [wrapper lifecycle tests](__tests__/integration/workspace-runtime.integration.typescript-launch.test.ts) separate from the [public TS/JS semantic matrix](../supi-code-intelligence/__tests__/acceptance/language-baseline-harness.ts). Required missing/unavailable behavior fails rather than skips. The matrix covers hover, definitions, references, meaningful implementations, document/workspace symbols, confirmed error → clean diagnostics, refresh, cross-file invalidation, Unicode-safe rename plan/apply and stale-plan rejection, and precise organize-imports. The TypeScript public matrix also checks unused-import removal, unchanged source during planning, stale-plan rejection, and preservation of unrelated text; native support is imports-only. Native TSX/JSX and module suffixes receive routing/synchronization checks rather than duplicate matrices. Existing stale-result and edit-safety suites remain in place.

[Bounded config comparisons](__tests__/integration/typescript-config-coverage.test.ts) compare TS6 and native TS7 `--showConfig` root-file coverage for TS/JS defaults, include/exclude, `allowJs`/`checkJs`, inherited patterns (including late-created files), and separate referenced projects. These cases found no false exclusion; filtering is unchanged. **Config coverage state is not TypeScript program membership**: imports may bring excluded files into a program, and references do not merge root-file lists.

Native TypeScript 7 offers `source.removeUnusedImports` through the same safe plan/apply workflow ([#554](https://github.com/mrclrchtr/supi/issues/554)); it removes unused imports only, not arbitrary unused declarations. Native TypeScript 7 advertises no `refactor*` kinds, so `code_action` extraction is unavailable there; no TLS/native feature-parity claim is made. Only the pinned combinations are tested, not every stable TS7 release. Focused qualification passed on macOS arm64 (Node 24.22.1) and Linux arm64 (Debian container, Node 24.22.0), including the native/TS6 public TS/JS matrix. The unused-import follow-up has local macOS arm64 verification only; its Linux verification remains pending. The pinned Linux/macOS CI jobs remain pending until they run; this is not a qualification claim for the complete multi-language baseline.

### Java startup and project JDKs

The JDK that starts JDTLS can differ from the JDK that builds your project. Set a compatible server runtime through the Java route without changing the shell or project compiler:

```json
{
  "lsp": {
    "servers": {
      "java": {
        "env": { "JAVA_HOME": "/path/to/compatible-server-jdk" }
      }
    }
  }
}
```

Use the [pinned acceptance JDK](../../scripts/language-baseline/pins.json) for the reference combination. Do not rely only on the launcher's minimum-version check: bundled Eclipse components can require a newer Java execution environment. If startup exits before `initialize`, inspect the Eclipse configuration log for an unresolved `osgi.ee` / `JavaSE` requirement. An empty stderr tail does not establish that the JDK is compatible.

For concurrent workspaces or isolated checks, pass separate writable `-data` and `-configuration` directories. Do not share a JDTLS data directory between processes. Restart or reload to establish a new runtime settings snapshot after changing the route configuration. SuPi does not select or install a JDK automatically.

### Postgres Language Server

The `sql` route runs the [Postgres Language Server](https://pg-language-server.com/latest/) (`@postgres-language-server/cli`) as `postgres-language-server lsp-proxy`. Install it as a project dependency (`pnpm add -D -E @postgres-language-server/cli`) or put it on `PATH`, and create its configuration file with `postgres-language-server init`. The route starts only where that `postgres-language-server.jsonc` exists, as in [nvim-lspconfig](https://github.com/neovim/nvim-lspconfig/blob/master/lsp/postgres_lsp.lua):

- Without a configuration file, the server connects to `127.0.0.1:5432` as `postgres`/`postgres`, which can be an unrelated local database.
- Its Postgres parser reports false syntax errors in other SQL dialects.

SuPi passes no database connection. The server reads it from its configuration file and from `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, and `PGDATABASE`. Without a connection, or with `db.disableConnection: true`, it still reports syntax diagnostics and the linter rules that need no schema; type checking, hover, and completion need the database ([Configure database connection](https://pg-language-server.com/latest/guides/configure_database/)). `lsp.servers.sql.env` adds environment values, for example `PGLS_CONFIG_PATH`.

`lsp-proxy` forwards to a daemon that all language-server clients of the same user and server version share; it stops when its last client disconnects ([Editor Integration API](https://github.com/supabase-community/postgres-language-server/blob/main/docs/reference/editor_integration.md)). The daemon reads the connection environment once, when it starts, and the environment overrides the configuration file. A per-checkout `PGPORT` passed through `env` or a wrapper therefore does not reach a daemon that another checkout started: every checkout then uses the first checkout's database.

Set a connection for one session through `lsp.servers.sql.settings` instead. SuPi sends it as `workspace/didChangeConfiguration` after initialization, and the server applies it as that session's client override, above the configuration file and the environment ([Configuration sources](https://github.com/supabase-community/postgres-language-server/blob/main/docs/configuration.md#configuration-sources)):

```json
{ "lsp": { "servers": { "sql": { "settings": { "db": { "port": 54322 } } } } } }
```

The override replaces the previous one as a whole. For a value that differs per checkout, such as a port derived from the worktree, configure a wrapper `command` that forwards the session to `postgres-language-server lsp-proxy` and sends that notification itself after `initialized`.

The server pushes diagnostics and advertises no `diagnosticProvider`, so a `.sql` file stays unconfirmed, as for every push-only route. It advertises hover, completion, code actions, and formatting, but no definitions, references, or symbols.

The previous default, `sql-language-server`, is no longer maintained. To keep using it, configure it explicitly:

```json
{
  "lsp": {
    "servers": {
      "sql": {
        "command": "sql-language-server",
        "args": ["up", "--method", "stdio"],
        "rootMarkers": [],
        "requireRootMarker": false
      }
    }
  }
}
```

The [installed-server integration test](__tests__/integration/client.integration.postgres.test.ts) covers the default launch configuration and unconfirmed syntax diagnostics. It runs when `postgres-language-server` is on `PATH`.

### Historical diagnostic audit

The following table describes diagnostic support, not the full semantic feature set. A push server can still provide hover, definitions, references, symbols, and refactors.

The table is a historical initialize-handshake audit performed on 2026-08-21 against the locally installed server versions. It is not a current retest. The TypeScript row also records a separate issue 407 adapter verification on 2026-09-13. That verification did not retest the other server binaries; their audit versions and statuses remain historical. The handshake is authoritative and can report a different mode after an upgrade; treat rows marked `unverified` as unknown until a probe confirms them. Pull-capability facts come from the official LSP specification (pull diagnostics are a 3.17 feature; 3.18 is the current specification at microsoft.github.io/language-server-protocol/specifications/lsp/3.18/specification).

| Language | Server binary | Pull diagnostics (probe) | Built-in SuPi mode | Notes |
|---|---|---|---|---|
| TypeScript / JavaScript | `typescript-language-server` 5.3.0 (audit, 2026-08-21); 6.0.0 (adapter verification, 2026-09-13) | No standard pull in the recorded checks | TypeScript request adapter when eligible; push observation otherwise | The 5.3.0 capability row is historical. The 6.0.0 adapter is described below. |
| Python | `pyright-langserver` 1.1.411 | Dynamic-only pull (confirmed) | Pull | No static `diagnosticProvider` in the initialize result; registers `textDocument/diagnostic` dynamically after `initialized`. The #320 handshake inspected only the initialize result and missed the registration. |
| Rust | `rust-analyzer` 0.0.0 (2026-08-10) | No (confirmed) | Push | No `diagnosticProvider` in the initialize result. |
| Go | `gopls` v0.23.0 | Conditional (confirmed) | Push | Default is push; `initializationOptions.pullDiagnostics: true` makes gopls advertise `diagnosticProvider`. Keep push while golang/go#70199 stays open; initial pull support tracked in golang/go#53275. gopls v0.23.0 pull reports omit the `kind` discriminator (`""`) and `resultId`; SuPi tolerates the empty-kind full report. |
| C / C++ | `clangd` 21.0.0 | No (confirmed) | Push | No `diagnosticProvider` in the initialize result. |
| Ruby | `ruby-lsp` 0.26.10 | No (confirmed) | Push | No `diagnosticProvider`. The server also refuses to start in a project that has a `Gemfile` without a `Gemfile.lock`. |
| Java | `jdtls` | Unverified | Push | Probe limitation: the wrapper needs a workspace launch configuration; the version probe did not respond. |
| Kotlin | `kotlin-lsp` LS-262.9593.0 | Static pull (confirmed) | Pull | Statically advertises `diagnosticProvider` in the initialize result, but only when started with `--stdio`; the built-in configuration provides the argument. |
| Bash | `bash-language-server` 5.6.0 | No (confirmed) | Push | No `diagnosticProvider` in the initialize result. |
| LaTeX / BibTeX | `texlab` | Unverified (not probed) | Push | Built-in route for `.tex` and `.bib`. Language IDs: `.tex` uses `latex`; `.bib` uses `bibtex`. No root marker is required. |
| HTML | `vscode-html-language-server` | No (confirmed) | Push | No `diagnosticProvider` in the initialize result. |
| SQL | `sql-language-server` 1.7.1 (former default) | No (confirmed) | Push | No `diagnosticProvider` in the initialize result. The current default, `postgres-language-server` 0.28.2, was checked separately on 2026-12-07: no `diagnosticProvider` either. |
| R | `R` 4.6.1 (languageserver) | No (confirmed) | Push | No `diagnosticProvider` in the initialize result. |

SuPi advertises static and dynamic pull support. It advertises server-requested refresh support too:

- `textDocument.diagnostic.dynamicRegistration: true`
- `workspace.diagnostics.refreshSupport: true`

A server gets pull diagnostics when it declares a valid `diagnosticProvider` during initialization. A server also gets pull diagnostics after it registers `textDocument/diagnostic`. The pull support stays active until the server removes the registration. SuPi validates registration parameters. Invalid parameters do not enable pull support. SuPi ignores other registration methods.

When a server sends `workspace/diagnostic/refresh`, SuPi returns `null` immediately. It then invalidates diagnostic evidence only and refreshes the owning client's tracked documents in the background. Unchanged open documents keep their input synchronization; SuPi sends no no-op `didChange`, `didClose`, or `didOpen`. It uses native pull or the tested TypeScript request adapter when available. Push-only routes keep partial or unconfirmed evidence. Actual disk changes use the normal document synchronization path, followed by one `didSave` when the server requested saves; repeated observations of the same content send no duplicate save. Overlapping refresh requests share one active pass and one newer pending demand; an active diagnostic transport stays owned until it settles. The refresh covers open, cached, and failed tracked documents. SuPi does not add workspace-wide `workspace/diagnostic` pulls.

Protocol support is separate from the configured mode. A server may support pull diagnostics and still use SuPi's push mode because the built-in configuration does not enable pull mode.

The LSP 3.18 specification adds `Diagnostic.message` markup content, guarded by the client capability `textDocument.diagnostic.markupMessageSupport`; SuPi's validator already accepts plaintext and markdown messages but does not advertise the capability. Other 3.18 features (snippet text edits, inline completion, folding-range refresh, multi-range formatting) are outside the diagnostic surface and are not implemented.

### Texlab diagnostic verification

Verified binary: **Texlab 5.26.0**. This separate verification does not revise the historical audit above or qualify other Texlab versions. The probe advertised pull support, opened a document with a syntax error, and then corrected and saved it.

| Protocol check | Observed result |
|---|---|
| Static `diagnosticProvider` | Not advertised |
| Dynamic `textDocument/diagnostic` registration | None observed |
| Explicit `textDocument/diagnostic` request | JSON-RPC `-32601` (`method not found`) |
| `publishDiagnostics` | Publications without a document version |
| Syntax error → corrected document | Error publication followed by empty publications |

Texlab supplies useful diagnostics through ambient push. SuPi shows observed errors as partial evidence and removes them after a correcting publication, but an empty publication does not confirm a completed clean check. `code_health` therefore keeps the file unconfirmed. A `push-settle` timeout ends the bounded observation window; it is not a failed diagnostic request or proof that Texlab is unresponsive. Longer waits, repeated publications, and restarts do not establish completion.

The [installed Texlab integration test](__tests__/integration/client.integration.texlab.test.ts) covers routing, the absence of a diagnostic provider/request adapter, and unconfirmed coverage. It runs when `texlab` is installed. See [ADR 0022](../../docs/adr/0022-request-confirmed-lsp-agnostic-diagnostics.md) for the unchanged evidence policy.

### Diagnostic evidence policy

See [`ADR 0022`](../../docs/adr/0022-request-confirmed-lsp-agnostic-diagnostics.md) for the decision record. SuPi uses one shared diagnostic engine with optional internal request adapters. It selects one source for each file:

| Source | Used when | Evidence result |
|---|---|---|
| Native LSP pull | A valid static or dynamic `diagnosticProvider` applies to the file. | A validated current report can confirm that file. |
| TypeScript request | The supported TypeScript route advertises `typescript.tsserverRequest` and the file type matches its configuration. | A complete validated phase collection can confirm that file. |
| Ambient push | No request source applies, or a request collection fails and a push is available. | Observation only; non-empty data may be partial, but it cannot confirm clean. |

Native pull uses `textDocument/diagnostic`. The client validates full and unchanged reports, carries result IDs, and applies a report only when the document synchronization and evidence revision are current. A valid native provider has priority over the TypeScript adapter when both apply. The adapter is internal and does not change the server's advertised capabilities.

The TypeScript adapter was verified with `typescript-language-server` 6.0.0 and TypeScript 6.0.3. It uses the running server's tsserver through `workspace/executeCommand` and `typescript.tsserverRequest`. It collects `syntacticDiagnosticsSync`, `semanticDiagnosticsSync`, and `suggestionDiagnosticsSync` in order, then validates and combines all three phases. It uses execution target `0` and does not start a second compiler. Conversion validates positions and categories and carries supported tags and related information. A missing, failed, malformed, cancelled, or superseded phase does not establish request evidence.

This adapter applies only when the command is `typescript-language-server`, the route advertises `typescript.tsserverRequest`, and the file suffix matches the route's `fileTypes`. The 6.0.0 verification does not retest other server binaries. Do not infer request support from a language name. Other routes need a valid native pull provider or remain on the ambient push path.

Push diagnostics are asynchronous and may omit a document version. An unversioned push for an open document is accepted only after that document's local sync moment; pushes for closed or untracked URIs, and pushes before that moment, stay fail-closed. This gate blocks some stale messages. It does not confirm diagnostic completion. Every accepted push remains observed or tentative. A document version, publication count, quiet interval, or later republish does not confirm it. Non-empty push diagnostics may be returned as partial evidence. An empty push stays unconfirmed or unavailable. Ambient pushes do not replace request-confirmed cache entries.

A request is file-scoped. A successful TypeScript collection confirms only the requested file and current document generation. It is not a check of every file in a TypeScript program, a workspace, or all language servers. Workspace refresh reports exact tracked-file coverage for `requested`, `confirmed`, `unconfirmed`, `failed`, and `removed` documents. A missing or removed file is reported in that refresh and is not kept in later tracked-file snapshots. A broad `code_health` maintenance pass can refresh active tracked files outside a requested directory; its refresh-attempt evidence is separate from the later diagnostic result scope and coverage. `code_health` keeps these coverage states separate from diagnostic entries.

Refresh and file collection share synchronization, evidence-revision, deadline, cancellation, cache, and response-validation rules. Duplicate requests for one route, file, synchronization, and revision share one job. The scheduler runs one request at a time per client route and allows at most 32 pending jobs. Refresh collection is sequential and stops at its shared deadline; unfinished files remain explicit in the coverage counts. The default refresh budget is 3,000 ms and the default push quiet window is 200 ms. The quiet window only ends an observation wait; it cannot confirm diagnostics.

Caller cancellation or deadline stops only that caller's wait. Explicit diagnostic requests use an owned transport lifetime: supersession drops queued jobs and stops future adapter phases but does not cancel an active protocol request. The route stays occupied until actual settlement or connection disposal. The owner timeout attempts protocol cancellation but does not prove that the backend stopped. The owner bound is at least 30 seconds (or a larger collection budget). A result from an obsolete document generation is discarded. Ordinary semantic requests still pass caller cancellation to the protocol transport.

First document enrollment is admitted between semantic query and refactor-planning attempts on the same current client. Each attempt covers input synchronization, its RPCs, and final acceptance; reads can still run concurrently. A refactor attempt retains admission through `prepareRename`/`rename` or `codeAction`/`resolve` and verified snapshot capture, but releases it before retries and the rename workflow's own cross-file enrollment. FIFO admission prevents later reads from overtaking a waiting first open. At most 1,024 operations may wait; excess demand fails rather than growing an unbounded queue, and the query result names that cause. First opens dispatch one at a time, so the bound limits waiting memory, not server load. Waiting preserves the caller's original signal and absolute deadline, and interrupted operations are removed before they can open a document. Disk content is read after admission. First opens for semantic or refactor demand also discard the caller's original parameters after a known input change; ordinary tracking can still adopt fresh content. Tracked-document updates, closes, workspace changes, and lifecycle invalidation do not wait: they still invalidate active evidence and discard queued request parameters. Closing a file cancels its queued opens, and stopping a client discards its queued work. Admission does not span retries, project warm-up, or whole tool/refactor workflows. Diagnostic transport ownership and confirmation remain separate and unchanged.

If another request first opens a document during an active semantic or diagnostic request, the client can synchronize and repeat the request once. The retry retains the caller's original signal and deadline. Content, workspace, close, and lifecycle changes still reject stale results. A diagnostic retry collects new request evidence; it does not promote an old cache. This retry is not route recovery. A second enrollment during the retry still rejects the result. Semantic failure reasons state whether the retry failed or was exhausted. The bounded `request.retry` debug event records the retry reason and outcome with the public call's opaque operation ID, when supplied. A completed RPC alone does not establish accepted semantic evidence.

A read-only semantic request can also retry once after an LSP `ContentModified` error (`-32801`). This retry shares the same one-retry budget as enrollment; it does not add another try. Before this protocol retry, the client waits 100 ms so an immediate retry does not race the same server analysis. The wait is cancellable, respects the original absolute deadline, and does not delay enrollment-only retries. The client keeps the original request parameters and checks changes from the first failed input revision. It runs the full input sync before retry and checks current inputs before it accepts a result. An enrollment is still the only input change that can permit a retry. A content, workspace, close, lifecycle, or retirement change blocks it. Client replacement, caller cancellation, and a deadline also block retry. The post-request check rejects a result if inputs change while that attempt runs. This error-code retry applies only to read-only semantic requests. Diagnostics, rename, code actions, and refactors keep the default policy and do not retry `ContentModified`. See the [LSP 3.17 message-ordering rule](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/#messageOrdering), the [retry guard](src/client/client-request-enrollment.ts), and the [client query path](src/client/client.ts).

Diagnostic collection does not close and reopen a document to obtain confirmation. It does not send a no-op `didChange` for that purpose. Refresh retains unchanged documents and their current server state, and resynchronizes changed or invalidated documents. A client restart may reopen tracked documents to restore client state; that is recovery, not diagnostic confirmation. Recovery skips documents closed or already reopened on the replacement and checks client ownership before reading or restoring failed state.

Server readiness follows LSP work-done progress: a created progress token is pending and never blocks readiness; an observed `begin` marks active work and makes the client not ready until its `end` or the bounded per-token timeout.

An explicit diagnostic refresh retries failed startup and exhausted process-crash routes in scope. It returns separate bounded startup-retry and process-crash reports. Healthy routes are reused, and process readiness is not diagnostic evidence. Recovery keeps the ADR 0020 rule: restart a push-only route only for a protocol-stall signal, not for unconfirmed evidence. A route with native pull or the TypeScript request adapter is not restarted because an ambient push is absent. Passive health display does not restart routes.

### Optional diagnostic configuration

Configuration overrides merge with the built-in server definitions. Use `.pi/supi/config.json` for one project or `<agent-dir>/supi/config.json` for all projects ([global config file](../../README.md#global-config-file)):

```json
{
  "lsp": {
    "servers": {
      "go": {
        "initializationOptions": {
          "pullDiagnostics": true
        }
      }
    }
  }
}
```

Gopls pull diagnostics stay opt-in while golang/go#70199 is open; without the option the built-in Go configuration stays in push mode. Kotlin's `--stdio` argument is already part of the built-in configuration and needs no override.

### Automatic workspace path policy

Automatic LSP work uses one path policy that does not change for each workspace runtime. It covers project discovery, route startup, warm-up, sentinel and source-file lists, created-file tracking, runtime guidance, and diagnostic summaries not tied to one request.

The policy excludes these directories by default: `.git`, `.cache`, `.pi`, `.pnpm`, `node_modules`, `dist`, `build`, `out`, `coverage`, `.next`, `.nuxt`, `.turbo`, and `__pycache__`. It also applies `code-intelligence.exclude` patterns and root or nested `.gitignore` rules. Patterns use gitignore syntax, including rules relative to each directory and `!` rules. Built-in exclusions cannot be enabled again. Symbolic-link directories are not visited. Other dot-directories, such as `.github` and `.storybook`, remain allowed.

Set `code-intelligence.exclude` in project or global SuPi configuration. A project list replaces the global list; `[]` clears configured patterns. Use `/supi-settings` to edit this shared list when the settings extension is installed. Reload or restart Pi after saving:

```json
{
  "code-intelligence": {
    "exclude": ["generated/**", "!generated/keep.ts"]
  }
}
```

An old `lsp.exclude` value is a migration error. Move it to `code-intelligence.exclude`; SuPi does not edit personal configuration for you.

An exact semantic request or exact-file health refresh can still route an excluded or external file when a compatible server is available. Explicit refresh can retry that file's failed route without applying automatic-discovery exclusions. Original route and document identities are preserved; display-path canonicalization does not merge alias routes. This does not add the file to automatic work. Configured diagnostic suppression still applies to diagnostic output.

Tsconfig and jsconfig filtering applies only to TypeScript and JavaScript-family files (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, and `.cjs`). Other-language diagnostics are not filtered by a nearby TypeScript or JavaScript project config. Automatic path exclusions and configured diagnostic suppression still apply. A single-file health result omits the `Tsconfig` coverage line for other languages.

### C-family document languages

The Code Intelligence workspace host can pass ordered, trusted-project [file associations](../supi-code-intelligence/README.md#cc-file-associations). The same snapshot selects the AST grammar and the LSP document language ID. A `.h` file can use `cpp` while retaining the existing `clangd` route. Associations do not change server commands, add suffixes, or establish compiler flags.

Direct library callers can supply a validated `fileAssociations` resolver through `LspRuntimeController` options. Without that option, the existing suffix-based document language IDs remain unchanged. The caller owns configuration trust.

### Custom server configuration

A custom server needs a command and at least one file type. Advanced server settings are JSON objects. They replace inherited settings as a whole; `initializationOptions` remains a separate initialize value:

```json
{
  "lsp": {
    "servers": {
      "custom": {
        "command": "custom-lsp",
        "args": ["--stdio"],
        "fileTypes": ["custom"],
        "env": { "CUSTOM_LSP_LOG": "debug" },
        "settings": { "custom": { "mode": "project" } },
        "initializationOptions": { "mode": "project" }
      }
    }
  }
}
```

Server settings use one snapshot for the active workspace runtime:

- An omitted `settings` field inherits the earlier object. `settings: {}` clears inherited settings.
- `workspace/configuration` reads that snapshot. A request without a section receives the complete object; an unknown section receives `null`.
- A configured snapshot is also sent through `workspace/didChangeConfiguration` after initialization.
- SuPi validates the JSON object shape, not server-specific setting names or values.
- Saved changes apply after reload or restart. A saved value does not prove that the server accepted it.

TypeScript and JavaScript servers format code-action edits, such as organize imports, with their own defaults (4-space indentation) unless settings say otherwise. SuPi does not infer formatting from Biome, Prettier, or EditorConfig. Both the `typescript-language-server` and native TS 7 backends read `typescript.format` / `javascript.format`:

```json
{
  "lsp": {
    "servers": {
      "typescript": {
        "settings": {
          "typescript": { "format": { "indentSize": 2, "tabSize": 2, "convertTabsToSpaces": true } },
          "javascript": { "format": { "indentSize": 2, "tabSize": 2, "convertTabsToSpaces": true } }
        }
      }
    }
  }
}
```

File types do not include a leading dot. If `rootMarkers` is omitted, the server uses the session root. With `requireRootMarker: true`, a route with root markers starts only inside a directory tree that contains one of them; files elsewhere have no route.

Disable one language with `lsp.servers.<language>.enabled: false`. Use `/supi-ci-status` from `@mrclrchtr/supi-code-intelligence` to see detected, running, and missing servers.

### Startup performance

Detected servers start concurrently. In a polyglot workspace, disable unneeded languages in `.pi/supi/config.json` or `<agent-dir>/supi/config.json`:

```json
{
  "lsp": {
    "servers": {
      "python": { "enabled": false },
      "rust": { "enabled": false }
    }
  }
}
```

If every server definition is disabled, the controller publishes an explicit `disabled` runtime state instead of an empty `ready` runtime. When a ready owner has no active client yet, it stays published for lazy routing while semantic capability remains pending.

## Public API

### Entry points

- `@mrclrchtr/supi-lsp/api` ([`src/api.ts`](src/api.ts)) — `LspRuntimeController`, the `WorkspaceLspRuntime` interface and its registry (`getWorkspaceLspRuntime`, `waitForWorkspaceLspRuntime`), configuration loading and types, coordinate helpers, and automatic path-policy helpers
- `@mrclrchtr/supi-lsp/provider/lsp-semantic-provider` ([`src/provider/lsp-semantic-provider.ts`](src/provider/lsp-semantic-provider.ts)) — `createLspSemanticProvider()`, which adapts a `WorkspaceLspRuntime` to the `SemanticProvider` contract of `@mrclrchtr/supi-code-runtime`

### Example

```ts
import { getWorkspaceLspRuntime, toLspPosition } from "@mrclrchtr/supi-lsp/api";

const state = getWorkspaceLspRuntime("/project");
if (state.kind === "ready") {
  const definitions = await state.runtime.definition(
    "src/index.ts",
    toLspPosition(6, 11),
  );
  if (definitions.kind === "completed") {
    // `data: null` is a successful no-definition observation.
    console.log(definitions.data);
  }
}
```

Runtime methods use raw 0-based LSP positions. `toLspPosition()` converts user-facing 1-based coordinates. Read-only semantic and diagnostic methods return `CodeQueryResult<T>` so completed empty protocol responses remain distinct from partial or unavailable requests. A ready runtime owner may contain only lazy routes: workspace semantic readiness requires at least one active ready client, while file readiness requires the routed client for that file to start successfully. Empty client sets and failed routes are unavailable, not vacuously ready.

Semantic and explicit diagnostic operations accept optional shared `CodeRequestControl` metadata. The semantic adapter preserves the exact value through `WorkspaceLspRuntime`. Semantic requests pass caller cancellation to the LSP transport. Explicit diagnostic requests use the owned transport lifetime described in [Diagnostic evidence policy](#diagnostic-evidence-policy): caller cancellation or a caller deadline ends only that caller's wait, and supersession does not cancel an active protocol request. The route stays occupied until actual settlement or connection disposal; an owner timeout attempts protocol cancellation but does not prove that the backend stopped. The opaque Debug Operation ID reaches sanitized request and diagnostic timing events. Ambient readiness, lifecycle, capability, and push-diagnostic events have no Debug Operation ID.

### What it provides

- `LspRuntimeController` for workspace lifecycle, status, and transition subscriptions
- `WorkspaceLspRuntime` for routing, readiness, semantic operations, tracked files, diagnostics, and recovery
- explicit ready, pending, inactive, disabled, and unavailable registry states
- a `SemanticProvider` adapter for `supi-code-runtime`
- precise rename and code-action edit conversion
- code-action kind-prefix filters, exact-title selection, and standard lazy edit resolution
- negotiated operation support in project-server status

Code- and source-action planners request exactly the caller's kind with `only` and
match the returned `CodeAction.kind` or its dotted descendants, never the title.
Entries outside `only` are dropped before validation. Disabled actions never match;
an optional exact title narrows the matches. Edit-only actions are validated before
planning. One eligible command-only action (`refactor*`, `source.organizeImports*`,
`source.fixAll*`; a command the server lists when it lists any) runs once: SuPi
advertises `workspace.applyEdit`, refuses every pushed edit with `applied: false`,
and plans the single edit captured while the command runs or shortly after it
answers, even when the server then reports the command as failed because the
edit was refused (clangd does). A timed-out or cancelled command keeps refusing late edits until it
settles. Touched open documents are re-sent as full text under a new version.
Running a command may still change server-side state. Resource operations,
snippets, annotations, malformed actions, and stale responses stay unavailable. Distinct matching plans return an
ambiguous result with each candidate's kind and title instead of selecting the first
action. Rename uses `prepareRename` when the server advertises it and otherwise uses
direct standard rename. Code actions choose generated names; plans preview them as
the server returns them.

Rename responses that need additional document state can trigger one bounded discovery/enrollment retry. SuPi validates edit shape and canonical mutation paths, enrolls at most 64 affected files on the same route, and requests fresh edits. The first response is not a plan. Numeric versions must still match. A null version for an open document requires verified synchronized-content evidence; the plan retains the request fingerprint and client version. Missing snapshots, changed inputs, a larger follow-up edit set, and unsafe edits remain unavailable. Planning and apply revalidate these preconditions; no version is discarded to make an edit fit.

Explicit maintenance retires routes whose project roots are confirmed missing or no longer directories. Retirement shuts down the route, clears its failure/recovery state, and prevents pending work from restoring it. Permission errors do not establish removal. Other routes and the workspace runtime owner remain active. Passive inventory reads do not perform this cleanup.

Clients, `LspManager`, and the default runtime implementation remain internal.

### Runtime split

`LspRuntimeController` owns:

- language-server detection and startup
- shutdown
- server configuration and missing-server inventory
- publishing workspace runtime state and aggregate lifecycle transitions
- projecting concrete client readiness into semantic capability state

`WorkspaceLspRuntime` owns:

- hover, definition, references, implementations, symbols, rename, and code actions
- file/workspace readiness waits
- tracked-file lifecycle and workspace change notifications
- diagnostics, summaries, refresh, and recovery
- project-server inventory and file support checks

This separation keeps lifecycle and status distinct from workspace operations. Each controller transition has a monotonic generation and an aggregate server snapshot. Semantic capability is ready while at least one concrete client is ready. A crash or late progress event moves capability back to pending only after the final ready client is lost. The ready runtime owner stays available for lazy routing.

#### LSP debug telemetry identity

Retained and persisted LSP debug events may identify local workspaces, servers, files, and requests for protocol diagnosis. All LSP producers share one identity vocabulary:

- `cwd` — absolute workspace root (event level)
- `server` — configured server name, e.g. `typescript`
- `file` — workspace-relative path
- `method` — exact LSP method, e.g. `textDocument/hover`
- `root` — server root, absolute where present

`runtime.transition` events carry `cwd` and a bounded `servers` array (name, status, ready, and an optional process-crash status reason; at most 16 entries) alongside the aggregate counts. `readiness.*` events carry `cwd`, `server`, and `root`; their messages and data never embed raw progress-token values. `request.timing` events carry the exact `method`, `server`, and `cwd`, plus the JSON-RPC error code: the server-reported code for failed requests, and the defined constant `-32095` (`LSP_REQUEST_TIMEOUT_ERROR_CODE`) for local timeouts; cancellations carry no code. Batch operations do not record one `request.timing` event per completed request: a `refresh-open` diagnostic pass and an all-roots workspace-symbol warm-up pass report their completed requests as `requests` on their own event, keyed by method with `count`, `totalMs`, and `maxMs`. Their failed, timed-out, and cancelled requests still record individual `request.timing` events. `diagnostics.timing` events carry `cwd`, `server`, and a workspace-relative `file` for `sync-file` operations; `refresh-open` stays aggregate. Their `collection` value identifies the source, such as `pull`, `typescript`, `mixed`, or `push`. Their `pull` value is `superseded` when the server answered but a newer evidence revision or document synchronization made the answer stale, and `failed` only for protocol or validation failures. A `diagnostics.refresh-repeat` event, with the caller's `operationId`, records each further pass of an explicit refresh that only a server-requested refresh overtook: `reason`, `pass`, `maxPasses`, `remainingMs`, and the previous pass's `unconfirmed` count. `diagnostics.publication` keeps bounded publication counts for observation; a count or late publication does not promote confirmation. `runtime.recovery` events carry `cwd`, bounded server and route-root identity, an outcome, and elapsed time for process-crash recovery. Diagnostic recovery events keep their existing bounded attempted/restarted server names. `capability.transition` events fire only on semantic ready↔pending transitions and carry `cwd` and the ready state — never for initialize, registration, or unregistration traffic. Code-intelligence events (`code-operation.*`, `workflow.timing`, `ast-scan.timing`) carry `cwd` only.

`document.open-failed` is a `warning` recorded when a routed client could not open a file, with `server`, a workspace-relative `file`, and the bounded `reason` (for example a full input admission queue); the caller only receives an unavailable result. `workspace-symbol.warm-pass` is an `info` summary of one all-roots warm-up pass: `server`, `roots`, `loadedRoots`, `inferredProbes`, `failedProbes`, `limited`, `elapsedMs`, and `requests`. Per-file `workspace-symbol.warm-probe` events stay at `debug` level and are not persisted; an all-roots pass records them only for probes that did not load a root (`open-failed`, `probe-unavailable`, `inferred`, `excluded`). `excluded` is a native TypeScript probe of a file its nearest project config excludes; the summary counts it under `inferredProbes`. The pass publishes one `tracked-files` `runtime.transition` for all files it opened, not one per file.

`ProjectServerInfo.statusReason` is present only for process-crash recovery states: `process-crashed`, `process-crash-recovery-pending`, or `process-crash-recovery-exhausted`. An LSP route is one configured server and workspace root. A route stays in `error` status for all three states.

Semantic evidence operations recover each required, previously running crashed route and wait for the shared replacement. Scoped workspace-symbol operations select routes by operation support and root intersection; unscoped operations select every known supporting route. Required routes start in parallel. File diagnostics can also recover their route. An explicit health refresh can retry failed startup and crashed routes in its scope, including routes without retained files, and can discover configured servers that are now available in Pi's environment. Server inventory, workspace readiness, and passive diagnostic snapshots do not start recovery. A healthy route is reused, and an explicit refresh can restore its automatic process-crash attempt budget after observing readiness. Ordinary semantic and diagnostic requests keep the automatic recovery limit. Recovery never claims diagnostic evidence from process readiness alone.

Identity strings — `cwd`, `server`, `file`, `method`, and `root` — are bounded to 512 UTF-16 code units (marker included; truncation appends `…`) and server lists to 16 entries. No raw protocol dumps, request/response params, diagnostic text, progress tokens, or unbounded file lists are recorded; `openFiles` stays a count. Identity fields are intentionally **not** secret-redacted — the debug registry still redacts secret keys and values, but server names, workspace-relative files, and method names pass through unredacted so local protocol failures stay diagnosable. The supi-debug package documents this disclosure for retained and persisted events.

### Architecture

```text
supi-code-runtime       canonical contracts + capability broker
        ↑
supi-lsp                semantic lifecycle + Workspace LSP runtime
        ↑
supi-code-intelligence  Workspace session + public code_* tools
```

The private `DefaultWorkspaceLspRuntime` is the single operational seam. It normalizes
paths and coordinates readiness, semantic requests, tracked files, diagnostics, recovery,
and owner-controlled shutdown around the package-internal manager. Clients and the manager
remain hidden from consumers.

See [`docs/adr/0016-workspace-lsp-runtime-interface.md`](../../docs/adr/0016-workspace-lsp-runtime-interface.md).
