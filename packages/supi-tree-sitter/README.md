<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-tree-sitter">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-tree-sitter/assets/social-preview.png" alt="SuPi Tree-sitter" width="100%">
  </a>
</div>

# @mrclrchtr/supi-tree-sitter — Structural code analysis library for SuPi

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers)

Parses source files with Tree-sitter and returns outlines, imports, exports, call sites, callees, syntax nodes, and custom query captures for 16 grammars, without a language server. The parser runs in an isolated Node process, so large files do not block the caller.

This is a library for TypeScript code, not a Pi extension. It registers no tools, commands, or settings. [`@mrclrchtr/supi-code-intelligence`](../supi-code-intelligence/README.md) bundles it and gives the agent its AST tools.

> **Looking for Tree-sitter tools in Pi?** Install Code Intelligence. Do not install this package directly in Pi:
>
> ```bash
> pi install npm:@mrclrchtr/supi-code-intelligence
> ```

**Context cost.** None. The library adds no text that the model sees. The tools that use it, such as `code_find` in AST mode, belong to Code Intelligence and are counted there.

## Install

For direct library use:

```bash
npm install @mrclrchtr/supi-tree-sitter
```

**Requires Node.js.** Structural analysis always runs in a Node.js child process. Under Bun, including compiled applications such as Pi-Bolt, install Node.js and put the `node` executable on `PATH`. If Node.js is not available, structural analysis reports an installation error. There is no Bun Worker or main-thread parser fallback.

## Public API

There is no package-root export. Use one of these subpaths:

| Subpath | Exports |
|---|---|
| `@mrclrchtr/supi-tree-sitter/api` | `createTreeSitterSession()`, `TreeSitterRuntimeController`, `detectGrammar()`, `getSupportedExtensions()`, `getStructuralSearchSupportedExtensions()`, and the result types (`TreeSitterSession`, `TreeSitterService`, `TreeSitterResult`, `OutlineItem`, `ImportRecord`, `ExportRecord`, `NodeAtResult`, `CalleesAtResult`, `CallSiteMatch`, `QueryCapture`, `SourceRange`, `GrammarId`, `SupportedExtension`, `StructuralSearchOperation`) |
| `@mrclrchtr/supi-tree-sitter/provider/tree-sitter-provider` | `createTreeSitterProvider(service)`: adapts a `TreeSitterService` to the `StructuralProvider` contract of [`@mrclrchtr/supi-code-runtime`](../supi-code-runtime/README.md) |

The JSDoc in [`src/api.ts`](src/api.ts) and [`src/types.ts`](src/types.ts) is the reference.

### Owned session

`createTreeSitterSession(cwd, options?)` starts one Structural Worker that you own. Always await `dispose()`; it terminates the Worker process.

```ts
import { createTreeSitterSession } from "@mrclrchtr/supi-tree-sitter/api";

const session = createTreeSitterSession("/project");
try {
  const outline = await session.outline("src/index.ts");
  if (outline.kind === "success" || outline.kind === "partial") {
    for (const item of outline.data) console.log(item.kind, item.name);
  }
  const callees = await session.calleesAt("src/index.ts", 42, 10, "direct");
} finally {
  await session.dispose();
}
```

The session methods are `canParse`, `outline`, `imports`, `exports`, `nodeAt`, `calleesAt`, `callSites`, and `query` (a custom Tree-sitter query for any supported grammar).

### Shared workspace runtime

`new TreeSitterRuntimeController(cwd, workspaceRuntime, fileAssociations?)` owns one Worker for a working directory. `start()` checks that the Worker can parse, then registers the structural provider in the shared `WorkspaceRuntime`; it returns `{ kind: "ready" }` or `{ kind: "unavailable", reason }`. `shutdown()` removes the provider and awaits the Worker exit. Code Intelligence uses this controller. A newer `start()` or `shutdown()` supersedes a pending start.

### Contracts

- **Results.** Every operation returns a `TreeSitterResult<T>` with one of these kinds: `success`, `partial`, `unsupported-language`, `file-access-error`, `validation-error`, or `runtime-error`. A `partial` result comes from a recovered parse: it contains usable `data`, a `reason`, and the available syntax-error ranges. Keep that state; do not treat it as complete data or as no data. `canParse()` tells only that a file can be read and parsed, not that its syntax or extraction is complete.
- **Coordinates.** Lines and characters are 1-based. Characters count UTF-16 code units, the same as LSP positions. Relative paths resolve from the session `cwd`, and a leading `@` on a file path is removed.
- **Cancellation and deadlines.** Each operation accepts an optional `CodeRequestControl` from `@mrclrchtr/supi-code-runtime/api` (for `calleesAt`, pass `{ depth, control }`). If the Worker does not stop within 250 ms after cancellation or the deadline, the library terminates the Worker process. Queued requests then run in order on a new Worker with empty caches.
- **C-family file associations.** By default, `.h` files use the C grammar. A direct caller can pass ordered rules; the first match wins, and patterns are case-sensitive globs relative to the project:

  ```ts
  const session = createTreeSitterSession("/project", {
    fileAssociations: [
      { pattern: "vendor/**/*.h", language: "c" },
      { pattern: "**/*.h", language: "cpp" },
    ],
  });
  ```

  The rules are fixed for the life of the session. This library does not read SuPi configuration; the caller decides which project rules to trust. Code Intelligence reads trusted project rules and gives the same rules to Tree-sitter and LSP.

## Language support matrix

The package bundles 16 grammars for 38 file extensions. All listed extensions support parsing, point-node inspection, and custom Tree-sitter queries without an LSP server. Grammar selection uses the file extension without case sensitivity, not a shebang.

**Yes** means that a built-in extractor or query exists. **No** means that the operation is not implemented for that grammar. Parser support does not guarantee complete extraction of every language construct.

| Language / grammar | File extensions | Outline | Imports | Exports | Call sites / callees |
|---|---|---|---|---|---|
| JavaScript | `.js`, `.jsx`, `.mjs`, `.cjs` | Yes | Yes | Yes | Yes |
| TypeScript | `.ts`, `.mts`, `.cts` | Yes | Yes | Yes | Yes |
| TSX | `.tsx` | Yes | Yes | Yes | Yes |
| Python | `.py`, `.pyi` | Yes | Yes | No | Yes |
| Rust | `.rs` | Yes | Yes | No | Yes |
| Go | `.go` | Yes | Yes | No | Yes |
| C | `.c`, `.h` | Yes | Yes | No | Yes |
| C++ | `.cpp`, `.hpp`, `.cc`, `.cxx`, `.hxx`, `.c++`, `.h++` | Yes | Yes | No | Yes |
| Java | `.java` | Yes | Yes | No | Yes |
| Kotlin | `.kt`, `.kts` | Yes | No | No | Yes |
| Ruby | `.rb`, `.gemspec` | Yes | No | No | Yes |
| Bash | `.sh`, `.bash`, `.zsh`, `.ksh` | Yes | No | No | Yes |
| HTML | `.html`, `.htm`, `.xhtml` | Yes | No | No | No |
| R | `.r` | Yes | No | No | Yes |
| SQL | `.sql` | Yes | No | No | No |
| LaTeX | `.tex`, `.sty`, `.cls` | Yes | Yes | No | No |

For a bulk scan, use `getStructuralSearchSupportedExtensions(operation)`. It returns operation-specific extensions: 38 for `outline`, 25 for `imports`, 8 for `exports`, and 31 for `call-sites`. It does not accept `callees` or public search-kind names.

### Mapping to Code Intelligence search

[`code_find` in AST mode](../supi-code-intelligence/README.md#language-support) uses these library operations:

| `code_find` kind | Structural operation | Match source |
|---|---|---|
| `definition` | `outline` | Extracted declaration names |
| `type`, `interface`, `class`, `method`, `enum` | `outline` | Declaration names filtered by outline kind |
| `import` | `imports` | Written import/source targets, not local aliases or resolved files |
| `export` | `exports` | Exported names |
| `call` | `call-sites` | Written call names, not symbol identity |

The `type` filter accepts `class`, `interface`, `type`, `enum`, `struct`, `union`, `record`, `object`, and `concept`. The other kind filters require an exact common outline kind. Not every grammar produces every kind. Results retain `nativeKind` separately. For example, Rust traits use the common `interface` filter but retain `trait`; Go structs retain `struct`, and Java records retain `record`. These do not become `class` results.

### Extraction limits

- TS/JS, Python, Java, Go, Rust, and C/C++ outlines include nested named declarations and members. They are not complete indexes of local variables, parameters, or anonymous expressions. Other languages retain their existing extraction depth. HTML outlines list only elements with non-empty `id` attributes. SQL outlines list supported `CREATE` declarations and first-level table/type members. LaTeX outlines list section headings and selected command, environment, label, acronym, glossary-entry, and color definitions.
- TypeScript and TSX use [checked build-time grammar patches](scripts/generate-typescript-wasm.mjs) for type-only star re-exports, arrays of qualified import types such as `import("node:fs").Dirent[]`, import types in generic calls such as `read<import("./api").Value>()` or `read<typeof import("./api")>()`, and import types with type arguments such as `import("typebox").Static<T>`. Runtime parsing retains the original source and coordinates; other grammar gaps still report recovered syntax.
- JavaScript-family imports collect `import` statements, not CommonJS `require()` calls. Exports collect file-level `export` statements, including TypeScript `export =`; they do not collect `module.exports` assignments or nested namespace exports. An eligible `.cjs` file can therefore return no imports or exports.
- Python imports retain `import`/`from` module targets, including relative prefixes. Java imports retain ordinary/static targets. Go imports retain single/grouped paths. Rust imports retain explicit `use` paths, `extern crate`, and external `mod` names; inline module bodies are not imports. C/C++ imports retain literal quoted and angle-bracket include targets. Grouped paths use explicit syntax only; no files or bindings are resolved. Conditional directives are written evidence, not proof of active dependencies. Dynamic loaders, computed targets, and C++20 module imports remain outside extraction support.
- LaTeX imports include package, class, source, and bibliography directives. Bibliography directives can refer to `.bib` files, but the grammar does not parse those files.
- Call-site and callee queries use syntax, not resolved symbol identity. Distinct sites have source ranges; repeated names on one line are not merged. Rust macro invocations are syntax evidence, not expanded calls. JSX tags and TypeScript/TSX import references in type syntax are excluded; dynamic import expressions remain call sites. Library callee queries work without LSP, but new `code_graph` targets require semantic readiness in Code Intelligence.
- `.jsx` uses JavaScript; `.tsx` uses the separate TSX grammar. `.h` uses C by default. An explicit session association can select C++ without changing the supported suffix set. `.zsh` and `.ksh` use Bash; this is not complete support for those shell dialects.
- Go module manifests (`.mod`), Ruby ERB templates (`.erb`), and BibTeX (`.bib`) have [built-in LSP routes](../supi-lsp/README.md#built-in-route-matrix), but no AST grammar. Unlisted extensions, including JSON, YAML, TOML, and CSS, have no grammar. Custom LSP configuration does not add one.

A recovered parse returns `partial` with usable data, a reason, and available syntax-error ranges. Callers must preserve that state instead of interpreting it as complete absence or discarding the data. `canParse()` remains a parseability check, not a claim that syntax or extraction is complete.

Sources: [extension and grammar map](src/language.ts), [operation support](src/operation-support.ts), [call-site queries](src/tool/call-sites.ts), [callee queries](src/tool/callees.ts), and [Code Intelligence kind filters](../supi-code-intelligence/src/analysis/search/pattern-analysis.ts). Regression tests cover [grammar mappings](__tests__/language.test.ts), [operation eligibility](__tests__/operation-support.test.ts), and [call-site queries](__tests__/call-site-languages.test.ts).

## Runtime limits

- **One Worker per session or controller.** The Worker runs in a dedicated Node child process with the V8 flag `--liftoff-only`, which prevents unsafe memory use when V8 compiles large grammars. The flag applies only to the Worker process; a crash in that process cannot stop the caller.
- **Caches.** The Worker reuses parsed trees for unchanged files (same path, grammar, and SHA-256 content hash) and compiled queries. It keeps at most 128 files with 32 MiB of source text, and 128 queries with 512 KiB of query text, and evicts the least recently used entry first.

## For maintainers

Run the structural benchmark on the same machine and dependency versions to compare cold and repeated outline and call-site results. It records measurements but sets no pass or fail threshold:

```bash
pnpm --filter @mrclrchtr/supi-tree-sitter bench:structural
```

Grammar WASM vendoring, regeneration, and package gotchas are in [`CLAUDE.md`](CLAUDE.md). The decision to isolate structural work in one Worker is in [ADR 0001](docs/adr/0001-isolate-structural-work-in-one-owned-worker.md). User-visible changes are listed in the [Code Intelligence changelog](../supi-code-intelligence/CHANGELOG.md); this package has no changelog of its own.
