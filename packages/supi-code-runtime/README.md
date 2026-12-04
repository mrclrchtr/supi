<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-code-runtime">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-code-runtime/assets/social-preview.png" alt="SuPi Code Runtime" width="100%">
  </a>
</div>

# @mrclrchtr/supi-code-runtime — Shared contracts for SuPi code intelligence

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers)

Lets the language-server runtime, the Tree-sitter parser, and the Code Intelligence tools exchange code facts through one set of types and one shared registry of what each workspace can do.

This is an internal library for SuPi maintainers. It is not a Pi extension: it has no tools, commands, settings, or UI, and it adds no text to the model's context.

## Install

Do not install this package directly. [`supi-lsp`](../supi-lsp/README.md), [`supi-tree-sitter`](../supi-tree-sitter/README.md), and [`supi-code-intelligence`](../supi-code-intelligence/README.md) bundle it. Install [`supi-code-intelligence`](../supi-code-intelligence/README.md) to get the code tools.

## Public API

One entry point: `@mrclrchtr/supi-code-runtime/api` ([`src/api.ts`](src/api.ts)). The JSDoc in the source files is the reference.

| Area | Main exports | Purpose |
|---|---|---|
| Capability registry | `getDefaultWorkspaceRuntime`, `WorkspaceRuntime`, `WorkspaceCapabilities` | Providers register per workspace; Code Intelligence reads the state |
| Provider contracts | `SemanticProvider`, `StructuralProvider`, `CapabilityState` | What a language-server provider and a parser provider must implement |
| Query results | `CodeQueryResult`, `completedCodeQuery`, `partialCodeQuery`, `unavailableCodeQuery`, `mapCodeQueryResult` | Outcome of a read-only semantic query |
| Request control | `CodeRequestControl`, `throwIfCodeRequestInterrupted`, `isCodeRequestInterrupted`, `isCodeRequestInterruption`, `isCodeRequestDeadlineError`, `CodeRequestDeadlineError` | Cancellation and deadlines for provider calls |
| C-family files | `createCFamilyFileAssociationResolver`, `defaultCFamilyLanguage`, `C_FAMILY_EXTENSIONS` | One C/C++ language rule set for the parser and the language server |
| Canonical types | `CodeSymbol`, `CodeLocation`, `CodeResult`, `OutlineData`, `RefactorRequest`, `RefactorResult`, `WorkspaceEdit`, and more; `childDeclarationLevel` | Shared shapes for symbols, locations, outlines, and refactors |

### Capability registry

`getDefaultWorkspaceRuntime()` returns one `WorkspaceRuntime` per process. It is stored on `globalThis`, so all bundled copies of this package share the same registry. Do not create a second `WorkspaceRuntime` for the same workspace.

Each workspace has two independent slots: semantic (language server) and structural (Tree-sitter). A slot without a provider is `unavailable`. `refactorAvailable` is `true` when the semantic provider has `refactor`, `rename`, or `codeActions`.

```ts
import { getDefaultWorkspaceRuntime } from "@mrclrchtr/supi-code-runtime/api";

const runtime = getDefaultWorkspaceRuntime();
runtime.registerSemanticPending(cwd, provider); // server started, still indexing
runtime.markSemanticReady(cwd);

const { semantic, structural } = runtime.getWorkspace(cwd);
if (semantic.state.kind === "ready" && semantic.provider) {
  const refs = await semantic.provider.references(file, { line, character }, control);
}
```

### Query results

Read-only `SemanticProvider` methods return `CodeQueryResult<T>`:

- `completed`: the query finished. `data` can be empty or `null`; that is a real answer, not a failure.
- `partial`: usable `data`, but one or more provider branches failed. Has a `reason` and optional metadata.
- `unavailable`: no result. Has a `reason`.

`StructuralProvider` methods return `CodeResult<T>`, which also separates unsupported languages, file-access errors, validation errors, and runtime errors.

### Request control

Provider methods accept an optional `CodeRequestControl`: a caller `AbortSignal`, an absolute deadline in Unix-epoch milliseconds, and an optional opaque Debug Operation ID. Adapters pass the same object through unchanged. The ID does not change cancellation. Use the helpers to stop work and to recognize interruption errors; `isCodeRequestDeadlineError` also recognizes deadline errors from other bundled copies of this package.

### C-family file associations

`createCFamilyFileAssociationResolver(workspaceRoot, rules)` validates ordered `{ pattern, language }` rules and throws on invalid input. Patterns are case-sensitive globs over workspace-relative paths. The first match wins; without a match, the suffix default applies (for example, `.h` is C). Rules only change files with a C-family suffix. The resolver does not read config or apply trust policy; the caller does.

## License

MIT
