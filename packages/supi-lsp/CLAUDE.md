# @mrclrchtr/supi-lsp

## Scope

This library owns semantic analysis through language servers.

There is no Pi extension entrypoint and no model-callable `lsp_*` tool surface. `supi-code-intelligence` owns the public `code_*` family.
User-visible `supi-lsp` changes go in `packages/supi-code-intelligence/CHANGELOG.md`; this package has none.
Before changing request, capability, or response handling, check the LSP spec matching the `vscode-languageserver-protocol` version in `package.json` (3.18: https://microsoft.github.io/language-server-protocol/specifications/lsp/3.18/specification/).

## Runtime architecture

`LspRuntimeController` owns lifecycle and status. `WorkspaceLspRuntime` owns routing, semantic readiness and operations, tracked files, diagnostics, and recovery. A ready controller publishes `{ kind: "ready", runtime }`; when every configured server definition is disabled, startup succeeds and the controller publishes `{ kind: "disabled", reason }` without creating a runtime owner. Runtime ownership is not semantic readiness: workspace readiness requires at least one concrete active-ready client, and file readiness requires a non-null routed client.

`WorkspaceLspRuntime` is an exported interface. `DefaultWorkspaceLspRuntime`, clients, and `LspManager` remain internal. Never add manager/client access to the public runtime.

The registry uses the shared core session-state helper and retains explicit ready, pending, inactive, disabled, and unavailable states. Pending polling uses `waitForWorkspaceLspRuntime(cwd)`. Empty workspace warm-up leaves the ready owner published and semantic registration pending so a lazy file route can still start; never promote via `Promise.all([])` or retract the owner solely because no client was proactive.

Runtime positions are raw 0-based LSP coordinates. Use `toLspPosition()` when starting from 1-based tool coordinates. Semantic and explicit diagnostic operations accept optional shared `CodeRequestControl` metadata. Preserve the exact value through adapters and runtime interfaces. Pass the exact signal and deadline into semantic requests and transport; the transport maps the signal to protocol cancellation and enforces the absolute deadline. Pass only its opaque Debug Operation ID to sanitized request and diagnostic timing events. Keep readiness, lifecycle, ambient push diagnostics, and direct library calls uncorrelated.

## Semantic and refactor behavior

The provider maps semantic requests to `WorkspaceLspRuntime`. Read-only semantic and diagnostic requests return `CodeQueryResult<T>`: protocol-level empty data is `completed`, multi-client incomplete collection is `partial`, and routing/request/synchronization failure is `unavailable`. Do not collapse these states back to `null` or `[]`. TypeScript `references`/`implementation` also become `partial` when another loadable `tsconfig.json`/`jsconfig.json` includes the file but owns no open file (`manager-typescript-coverage.ts`): tsserver searches only loaded projects. A project with its own file in the answer counts as searched. A project that owns no file (its program holds only other projects' files) is never reported: no open file or answer could show it as loaded. The native server reports no project membership, so workspace-symbol warm-up treats a probe file its nearest config excludes as `inferred` (probe event outcome `excluded`) and tries the root's next candidate. No gap applies when the queried position names a top-level declaration its ES module does not export (`typescript-file-local.ts`). Configs extended by another config are skipped as bases. With tsserver (non-native backend), `implementation` is always `partial` when other non-base projects exist: tsserver searches only the file's default project.

Public code-intelligence refactors currently use:

- `rename_symbol` → `textDocument/prepareRename` when advertised, then `textDocument/rename`
- `code_action` → code actions for a range with `only: [kind]` (kind under `refactor`)
- `source_action` → code actions for the whole document with `only: [kind]` (kind under `source`); retried twice (500 ms, 1 s) while no action of the kind returns, because typescript-language-server omits fix-all/unused source actions while diagnostics are pending

Code-action planning uses `context.only` and `Invoked`, drops returned entries outside `only` before validation (typescript-language-server adds quickfixes with empty nested command titles), resolves lazy edit-only actions when advertised, matches `CodeAction.kind` by prefix (never title), excludes disabled actions, narrows by exact title when given, and returns ambiguity with candidate kind/title for distinct normalized edits. One eligible command-only action (`refactor*`, `source.organizeImports*`, `source.fixAll*`, listed in `executeCommandProvider.commands` when present) runs inside a per-client capture window (`client-edit-capture.ts`): every `workspace/applyEdit` gets `applied: false`, exactly one becomes the plan, touched open documents are re-sent with a version bump, and preconditions are rebased to the new version (`refactor-command-capture.ts`). Resource/file operations and snippet edits remain unavailable; never advertise `snippetEditSupport`.

Diagnostic severity: Error (`1`), Warning (`2`), Information (`3`), Hint (`4`). The default threshold is `1`.

## Transport gotchas

`client/transport.ts` wraps `vscode-jsonrpc`'s `createMessageConnection`. `JsonRpcRequestError` aliases `ResponseError` so server-request handlers retain JSON-RPC error codes. Timeouts use `CancellationTokenSource` plus `Promise.race`, and pass the token to `sendRequest`.

During shutdown, `vscode-jsonrpc` may emit `Cannot call write after a stream was destroyed` when a server writes after stream closure. This is harmless cleanup noise.

## Diagnostic behavior

See [ADR 0022](../../docs/adr/0022-request-confirmed-lsp-agnostic-diagnostics.md) for the full decision.

- `ClientDiagnostics` owns open documents, cache entries, request scheduling, waiters, refresh, and push observation. `LspClient` delegates through behavioral methods and does not expose these maps.
- Choose evidence per file in this order: valid native pull, the internal TypeScript request adapter, then ambient push observation. The TypeScript adapter requires the `typescript-language-server` command, an advertised `typescript.tsserverRequest`, and a matching configured file type. It collects syntax, semantic, and suggestion phases from the running tsserver.
- Request evidence is file-scoped and applies only after the shared synchronization and evidence-revision checks. It is not proof for a workspace, every file in a TypeScript program, or every language.
- Ambient `publishDiagnostics` is observed or tentative only. A version, publication count, quiet period, or republish never confirms clean. Non-empty observations may be partial; an empty observation is not a clean result.
- One client route has one active request and a bounded pending queue. Duplicate requests for one file, synchronization, and revision share work. Caller cancellation or deadline stops only that caller's wait. Supersession drops queued jobs and stops future adapter phases; it does not cancel an active protocol request. The route stays occupied until actual settlement or connection disposal. The owner timeout attempts protocol cancellation but does not prove that the backend stopped. Late obsolete results are discarded.
- Refresh returns exact `requested`, `confirmed`, `unconfirmed`, `failed`, and `removed` coverage. An explicit refresh overtaken only by `workspace/diagnostic/refresh` pulls again within its budget (`MAX_EXPLICIT_REFRESH_PASSES`); input changes still fail closed. Retain unchanged documents, resync changed or invalidated documents, and do not close/open or send a no-op change to obtain diagnostic confirmation.
- A client restart may reopen tracked documents to restore state. That reopen is recovery, not diagnostic confirmation. Recovery restarts push-only routes only for protocol-stall signals, never for unconfirmed evidence alone.
- Passive snapshots compare a pre-read disk stamp per open document (`client-disk-stamp.ts`, stored in `SemanticInputBarrier`). Record a stamp only from a stat taken before a read whose content the document now equals; a stat after the read would claim confirmation for older content. A changed stamp makes the document `unconfirmed` with `reason: "disk-changed"`. Preserve `reason` in every evidence aggregation (`preferEvidenceDocument`).
- Session startup uses prune → refresh → prune because late `publishDiagnostics` can recreate stale entries. Diagnostic reads also filter missing files with `existsSync`.
- Clear pull `resultId` state after file creation so cross-file diagnostics recompute. `didClose`, prune, refresh deletion, and shutdown must release pending waiters.
- Workspace sentinels include `package.json`, root lockfiles, `tsconfig*`, and generated `*.d.ts` files. Successful `write`/`edit` calls trigger soft recovery for sentinels and configured source extensions.
- Diagnostic timing records the request source. Publication counts remain bounded telemetry only.
- Partial and unavailable file diagnostics originate in `client-diagnostic-collection.ts`, `incompleteDiagnosticResult()` in `client-diagnostic-evidence.ts`, and `#verifyDiagnosticInputs` in `client-diagnostics.ts`.

## Configuration

`loadConfig()` reads `lsp.servers` from SuPi project/global config. `.pi-lsp.json` is not read. Built-in keys are language IDs, not binary names; `cpp` aliases to `c`.

Always-on policy:

- `lsp.servers.<language>.enabled: false` is the language opt-out.

`code-intelligence.exclude` contains gitignore-style patterns for automatic LSP workspace work and broad AST searches. The LSP policy also reads root and nested `.gitignore` files. Built-in private, generated, and dependency directories stay excluded and cannot be enabled again. Explicit semantic requests for one exact file can still route an excluded file; this does not add the file to later automatic work. Runtime and AST consumers use one immutable configured-pattern snapshot per active session. Diagnostic output keeps its configured suppression. An old `lsp.exclude` value is a migration error.

`didOpen` language IDs must follow the server's document contract rather than blindly reuse the extension: ERB uses `erb`, Go module manifests use `go.mod`, and shell dialect extensions use `shellscript`. Trusted C-family associations change only the C-family document ID. They do not change the configured server route. Standalone LSP runtimes keep the existing suffix mapping unless the caller passes an association resolver.

Thread `ctx.cwd` through manager and formatting code; do not use `process.cwd()` for workspace path resolution.

## Tests

Required TypeScript integration tests use `typescript-language-server` and `tsserver`. Python and Bash integration tests skip when their binaries are unavailable. All optional suites use `describe.skipIf(!HAS_COMMAND)`. `__tests__/integration/` runs in the root Vitest project `servers` (after the unit project, limited workers, 10 s test timeout); keep server-free tests out of it.

To debug a `servers` or language-baseline acceptance failure, set `SUPI_TEST_DEBUG_DIR=<dir>`: `__tests__/helpers/server-test-debug.ts` writes each failed test's debug events as JSON there, and the whole file's events when a suite hook such as `beforeAll` fails. Add `SUPI_TEST_DEBUG_PASSED=1` to also write passing runs and compare timelines of a flaky test. CI uploads the failure captures as the `language-baseline-debug-<os>` artifact. To rerun a failure against the pinned servers, provision them with `scripts/language-baseline/provision.mjs --local` ([CI verification](../../docs/conventions/ci-verification.md)).
