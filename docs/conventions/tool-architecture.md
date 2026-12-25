# Tool package architecture convention

This document defines the preferred internal architecture for SuPi packages that register model-callable tools with Pi. `package-layout.md` defines folder layout; this document defines metadata, workflow, result, runtime, and presentation seams.

## Core rule: one public-surface source

Every registered tool keeps its public surface in one place: its per-tool directory under `src/tool/` (§ Per-tool directory layout). Do not hand-maintain the same names or enum values in schemas, routers, status views, and tests.

Each `src/tool/<name>/spec.ts` must export exactly one static spec object whose `name` matches the directory. The schema audit imports this object without creating a session. A factory alone is not discoverable.

A tool's `spec.ts` owns:

- canonical name and label
- parameter schemas and native result `outputSchema` (declared locally or in a paired `structured.ts` / `structured-schema.ts`)
- execution bindings — put `execute` on the spec when it needs no runtime dependencies. For dynamic parameters or execution, export the factory alongside the static spec and bind its result at registration time.
- concise purpose and substrate metadata
- `annotations` — audited behavior hints (§ Namespaces and annotations)

The paired `guidance.ts` owns the description, snippets, and guidelines. Registration imports each tool's spec and guidance; alignment tests assert that registration matches the spec modules.

## Preferred module depth

A tool-bearing package normally separates five concerns:

1. **Metadata** — names, schemas, descriptions, and guidance.
2. **Workflow** — intent policy, readiness, target resolution, and typed outcomes.
3. **Result assembly** — sections, evidence lists, totals, omission metadata, provenance, and actions.
4. **Presentation adapters** — markdown and TUI projections over assembled results.
5. **Pi adapter** — `pi.registerTool`, lifecycle hooks, commands, and execution-control translation.

The Pi adapter should register metadata, invoke one workflow interface, and map the result. Filesystem, parser, language-server, and evidence policy do not belong there.

A deep workflow module hides multiple decisions behind a small interface. A forwarding module that merely renames another method adds no depth and should usually be removed.

## Per-tool directory layout

Every registered tool gets its own directory under `src/tool/`, regardless of how many tools a package registers. One invariant beats per-package judgment: all code for one tool lives in one directory. The directory name matches the tool name (snake_case).

```text
src/tool/
  <tool_name>/
    spec.ts      — canonical name and label, parameter schema, execution bindings
    guidance.ts  — description, prompt surface, and config defaults
    execute.ts   — execution and workflow glue (role name may vary, e.g. workflow.ts)
    result.ts    — result assembly; sole producer of model-visible content and details
    render.ts    — transcript display (or a render/ subfolder)
  <shared tool modules>  — formatting, paging, or result cores used by 2+ tools
```

Rules:

- Files inside a tool directory are role-named; the directory carries the tool name.
- A tool directory holds only that tool's files. Shared modules live at `src/tool/` level; infrastructure that is not tool-specific lives in package-level domain folders (`target/`, `audit/`, git helpers, …).
- Registration (the Pi adapter) imports each tool's spec and guidance and holds no tool-specific logic.
- Presentation for one tool lives in its directory (`render.ts` or `render/`); package-wide UI lives in `ui/`.
- The schema and prompt audits discover tool directories by `spec.ts` or `guidance.ts` and require both. The registration test checks that each registered SuPi tool has a matching directory in its owning package. Reviewer-only tools declare both surfaces in `REVIEW_CHILD_TOOL_SPECS` instead.
- Keep spec and schema dependencies cycle-free: put shared parameter schemas and constants in leaf modules such as `input.ts`, and keep runtime modules from importing `spec.ts`; Biome's `noImportCycles` rule and, for `execute.ts` modules, its `noRestrictedImports` rule enforce this, and `scripts/__tests__/tool-schema-integrity.test.mjs` checks the serialized provider shape.
- Optional files are allowed: tiny tools may not need separate execute or render modules. Every regular tool has `spec.ts` and a `guidance.ts` that declares its description, even when it omits `promptSnippet` and `promptGuidelines`; `result.ts` exists for every tool that returns model-visible results.

## Context channel ownership

Each Pi context channel (`../pi/context-architecture.md`) maps to exactly one seam. Content placement rules live in `../pi/tool-guidance.md` § Content Budget and Placement; this section assigns code ownership.

| Channel | Billing | Owning seam |
| --- | --- | --- |
| `description`, `promptSnippet`, `promptGuidelines`, schema field descriptions | Tier 1 prefix | Metadata (spec + guidance) |
| System-prompt injection, skill catalog entries | Tier 1 prefix | Pi adapter; skill files |
| Result `content`, injected message `content` | Tier 2 addition | Result assembly |
| Result `structuredContent` | Programmatic; selected script output becomes model content | Result assembly, projected against the registered output schema |
| Result `details`, `pi.appendEntry`, spill files | Free | Result assembly; session code |
| Transcript renderers, TUI components | Never sent | Presentation adapters |

### Metadata rules

- Canonical names and labels are metadata and live in the tool's `spec.ts`; the prompt surface lives in the paired `guidance.ts`.
- Do not split the prompt surface into per-field modules. `description`, `promptSnippet`, and `promptGuidelines` change together; the fields themselves are the fact homes.
- Lazy tools that the model activates mid-session through a loader ship `description` only and omit `promptSnippet`/`promptGuidelines`. A tool gated by a session-start availability check (`consulting_run`) may ship them.
- Prompt-surface config defaults derive from the same constants; keep them beside the content to prevent drift.

### Result rules

- The result module is the sole producer of final `content`, native `structuredContent`, and UI/state `details`, and owns text truncation and spill-file policy. A per-tool `structured.ts` may own the allowlisted script projection; it consumes canonical facts, not rendered text or copied UI details.
- Cut text output with `truncateHeadToSpill` from `@mrclrchtr/supi-core/spill`: it keeps the head within Pi's limits, spills the full output, and names the `read` offset to continue at. Call `writeSpillFile` directly only for content read whole (JSON) or a preview that is not a prefix of the spilled file.
- Presentation folders (`render/`, `ui/`, markdown/TUI adapters) never produce model-visible text; result assembly never lives under a presentation folder.

## Result module naming

Name result modules after pi's vocabulary: `execute()` returns an `AgentToolResult` (`content` + `details`), and this seam is result assembly. Use `result`, not `output` — "output" is pi's truncation-limit and transcript vocabulary and would collide.

Each tool's result assembly lives in `src/tool/<tool_name>/result.ts`. Shared result cores, formatting, or paging used by two or more tools live as named modules at `src/tool/` level; infrastructure that is not tool-specific lives in package-level domain folders.

Placement rules:

- Result assembly never lives under `render/` or `ui/`, and not at the package root once `src/tool/` exists. The `tool-result-placement` hk step rejects `result.ts`, `output.ts`, and `*-result.ts` outside `src/tool/` in such packages. Name readers of stored results after their domain, e.g. `review-session-entry.ts`.
- Transient `onUpdate` progress text may live in workflow/execution modules; final results must be built by the tool's result module.
- Legacy names (`output.ts`, `review-result.ts`) are renamed when the package migrates to the per-tool layout.

## Typed outcomes

Workflow seams return immutable facts, not presentation strings. Keep these outcomes distinct:

- completed
- invalid input
- disambiguation
- unavailable capability
- timeout
- partial evidence

Internal defects may throw. A whole-tool capability failure should throw from the Pi executor; valid searches with zero matches are successful completed outcomes.

Mutable providers, clients, managers, caches, and target records should not cross a public workflow seam.

## Result assembly

When multiple tools share result policy, centralize it. Result assembly should be the sole consumer of workflow facts and the sole source for:

- section status
- evidence and actionable lists
- candidate, shown, and omitted totals
- unknown-remainder and partial-reason metadata
- confidence and provenance
- next queries and read-next actions
- native script data and structured UI/state details

Markdown, native script, and TUI adapters consume canonical assembly independently. None parses another representation or collects evidence. Local collector/assembly changes may expose existing observations as named typed facts rather than presentation atoms.

Keep caller selection and collection limits separate from text/TUI preview reductions. Each representation's counts describe its own list. A complete native list must not carry a shortened text preview's omitted count; an unknown collection remainder remains unknown. Health returns every collected diagnostic-file/server entry (with its per-file message limit); Refactor Plan returns every proposed edit; Orientation retains the focus, ordering, caller cap, and collection limits independently of text budgets. Snapshot references describe captured observations, not refresh operations.

The Pi adapter forwards `outputSchema` and `structuredContent` unchanged, including through child profiles. Preserve UI/state fields consumed by hooks (for example Apply recovery's `details.data.changedFiles`). Hooks replacing `content` must also replace `structuredContent` or Pi removes it. See [Execution and Results](../pi/tool-guidance.md#execution-and-results) for failure routing and schema-validation responsibility. Pi does not validate output schemas at runtime.

Structured output and tool exposure are independent. Test schema conformance and JSON round-tripping on the registered tool. For callable tools, also test the real default Codemode route. For `model-only` tools, verify structured results directly and confirm that Codemode cannot call them.

## Schemas and exact-one inputs

Use structurally explicit inputs when one of several intents is valid. For model-provider compatibility, prefer closed objects with one-key cardinality over schema unions or literals.

For example, a target selector may admit one of `handle`, `anchor`, `symbol`, or `file`, with each tool allowing only the branches it can honor. Do not accept contradictory flat fields and resolve them through precedence.

Runtime validation still matters for direct tests and callers that bypass Pi schema validation. For mixed batches, attribute validation errors to the invalid item. Test a valid selector followed by an invalid sibling.

Keep the input vocabulary uniform across tools:

- Parameter names are camelCase (`maxResults`, `timeoutMs`), never snake_case. Exact-one branch keys that name an operation (`rename_symbol`) are the exception.
- Every object in a parameter schema sets `additionalProperties: false`, so a misspelled field fails instead of being ignored.
- Counts and limits are `Type.Integer` with a `minimum`, not `Type.Number`.
- One concept keeps one name and shape: a `{ file, line, character }` source position is `anchor`; a single path filter is `scope` (string) and a set of search roots is `scopes` (array).
- To add a description to a shared schema, wrap the spread in its constructor: `Type.Optional(Type.Integer({ ...Shared, description }))`. `Type.Optional({ ...Shared })` makes TypeBox's `~optional` marker enumerable and leaks it into the provider schema; `scripts/__tests__/tool-schema-integrity.test.mjs` rejects that.

## Capability and path semantics

Runtime modules determine whether a capability exists; metadata defines its public label; presentation adapters render it. Avoid scattering strings such as `hover(file,line,char)` across runtime, guidance, status, and tests.

Normalize path and URI semantics consistently:

- preserve a leading `@` as part of the path
- workspace-relative resolution
- `file://` URI decoding
- platform-specific drive handling

Shared helpers live in `@mrclrchtr/supi-core/project` when more than one package needs the same behavior.

## Workspace runtime interfaces

A reusable runtime should expose a workspace-scoped interface, not its mutable manager or clients. Registry state should distinguish ready, pending, inactive, disabled, and unavailable.

Current examples:

- `supi-lsp` exports `WorkspaceLspRuntime`; `LspRuntimeController` owns lifecycle and status while the runtime owns semantic operations, routing, diagnostics, and recovery.
- `supi-tree-sitter` exports an owned structural runtime for parser reuse; its lifecycle controller publishes the provider through `WorkspaceRuntime`.
- `supi-code-runtime` brokers canonical semantic and structural capability state. `WorkspaceRuntime` is the only process-shared provider seam.

Reuse the core session-registry helper for normalized workspace-keyed state. Keep package-specific state unions and wait policy local.

## Setting-gated tools

A tool that a setting turns on or off stays registered for the whole session. Register it with `defaultActive: false` in its spec, and switch it with `setToolsActive()` from `@mrclrchtr/supi-core/session` in `session_start` and in the setting's `afterPersist` (or the module's `apply`). Then a change in `/supi-settings` applies to the running session without `/reload`.

Never gate `registerTool()` on config read at load time: such a tool appears or disappears only after a reload. Examples: `syncTuiRenderTool` (`supi-debug`), `syncContextReportTool` (`supi-context`), `syncWebSearchTool` (`supi-web`).

Pass the setting as the cause, `setToolsActive(pi, [name], enabled, { owner: "supi-<pkg>", setting: { section, key, cwd, trust } })`, so `context_report` can report which setting and scope turned the tool on. Name every setting that the decision needs; a runtime condition such as an installed CLI needs no cause.

## Ownership declarations

Call `declareToolOwner(spec.name, "supi-<pkg>")` from `@mrclrchtr/supi-core/context` next to each `pi.registerTool()`, and `declarePromptSection(name, "supi-<pkg>")` where a package sets a `systemPromptOptions.sections` entry. Pi's `sourceInfo` names the installed package that loaded the code (the workspace root in development, the bundling package for bundled extensions); the declaration names the package that defines it. `scripts/__tests__/tool-registration-metadata.test.mjs` checks tool owners.

## Namespaces and annotations

Pi passes both fields through `pi.getAllTools()` and does not enforce them ([Tool Exposure](https://github.com/earendil-works/pi/blob/main/docs/extensions.md#tool-exposure) in the installed Pi docs).

**Namespaces** group codemode-callable tools. The `codemode` section of the system prompt lists each namespace in one line with its `description`; scripts look it up with `api(name)` or `describeNamespace(name)` and scope searches with `api({ query, namespace })` or `searchTools(q, { namespace })`. A namespace-scoped search matches only the tools' own text, not the namespace `description` or `instructions`, so a word that only the namespace uses finds nothing.

- Each package keeps one `ToolNamespace` constant in `src/tool/namespace.ts`, and its `register.ts` files attach it. Every tool of the package shares that object.
- `description` is one sentence and appears in the listing. `instructions` load only through `api(name)` (when the namespace is short) and `describeNamespace()`, so they hold ordering hints (resolve → graph/inspect, plan → apply) and never safety-critical rules. Those rules stay in each tool's own description.
- Model-only tools (`agent_*`, `ask_user`, `review_run`, `review_feedback`, `consulting_run`) have no namespace. Codemode never lists them, so a namespace would only group them in `getAllTools()`.

| Namespace | Package | Tools |
| --- | --- | --- |
| `code` | `supi-code-intelligence` | `code_*` |
| `web` | `supi-web` | `web_*` |
| `batch` | `supi-codemode` | `bash_batch` |
| `process` | `supi-processes` | `process_*` |
| `recovery` | `supi-pi-patches` | `read_page`, `failed_script` |
| `review` | `supi-review` | `review_audit` |
| `debug` | `supi-debug` | `debug`, `tui_render` |
| `context` | `supi-context` | `context_report` |
| `cache` | `supi-debug` | `cache_forensics` |

**Annotations** carry MCP semantics. A missing hint falls back to the pessimistic MCP default (not read-only, may be destructive, open world). Therefore every owned tool declares all four hints in its `spec.ts`, including the Review child-only tools. `scripts/__tests__/tool-schema-integrity.test.mjs` checks the specs for completeness and coherence; `scripts/__tests__/tool-registration-metadata.test.mjs` checks what registration forwards.

Audit the effects, not the name:

- **read-only** means no change to the workspace, user config, or session history the model relies on. SuPi-owned spill files under the OS temp directory, pruning of expired SuPi-owned replays, and append-only session metadata outside the model context do not count.
- **destructive** means the tool may overwrite or delete user data, or it starts work that can do so.
- **open world** means the tool reaches external services or runs code that can reach them.

| Tool | RO | Destr. | Idem. | Open | Rationale |
| --- | --- | --- | --- | --- | --- |
| `code_resolve`, `code_inspect`, `code_graph`, `code_find`, `code_health` | ✓ | – | ✓ | – | Language-server and syntax-tree queries over the workspace. `code_health refresh:true` only retries failed server routes. |
| `code_orientation` | ✓ | – | ✓ | ✓ | Read-only by default. Exemption: Gradle observation runs project build logic, which may write caches or download dependencies, but only after an explicit per-project allow. That consent covers its effects. The open-world hint stays because the run can reach the network. |
| `code_refactor_plan` | ✓ | – | ✓ | – | Stores a preview in memory. Edits that a server pushes are captured and refused, so no file changes. |
| `code_refactor_apply` | – | ✓ | ✓ | – | Overwrites workspace files. Apply consumes the plan, so a repeated `planId` is rejected without further effect. |
| `web_fetch_md`, `web_search`, `web_docs_search`, `web_docs_fetch` | ✓ | – | ✓ | ✓ | Public web, Firecrawl, bx search, and Context7. Large results spill to temp files. |
| `debug`, `cache_forensics`, `context_report` | ✓ | – | ✓ | – | Read live state or past session logs. Large results spill to temp files. |
| `tui_render` | ✓ | – | ✓ | – | Renders a stored tool result through its TUI renderers in memory. It never runs the rendered tool. |
| `process_start` | – | ✓ | – | ✓ | Starts session Bash, which can change files and reach the network. |
| `process_list`, `process_result` | ✓ | – | ✓ | – | Read session records and logs. Collecting a result suppresses a pending notice without changing the result. |
| `process_stop` | – | – | ✓ | – | Requests cancellation of one owned command. Repeated stops are harmless. |
| `bash_batch` | – | ✓ | – | ✓ | Delegates to Bash; commands can change files and reach the network. |
| `read_page` | ✓ | – | ✓ | – | Delegates text reads to the session's `read` tool. |
| `failed_script` | ✓ | – | ✓ | – | Reads only failed script source on the current session branch. |
| `review_audit` | ✓ | – | ✓ | – | Reads replays. A read prunes only expired SuPi-owned replay files. |
| `review_feedback` | – | – | ✓ | – | Records Finding Assessments as custom session entries; never changes findings, Task Verdicts, or code, and identical retries add nothing. |
| `review_run` | – | ✓ | – | ✓ | Starts model-backed Reviewer Sessions, optionally with Web tools, and may store replays; in TUI and RPC they run in the background by default. Reviewers get `bash`; inspection-only is a protocol, not access control. |
| `submit_review`, `decline_review_recovery` | – | – | – | – | Child-only. Each records one in-memory result and ends its child session; a second call conflicts or overwrites. |
| `agent_run` | – | ✓ | – | ✓ | Starts child sessions. Depending on the profile, they get shell, edit, and Web tools. |
| `agent_list` | ✓ | – | ✓ | – | Lists saved conversations. |
| `git` | ✓ | – | ✓ | – | Child-only. Runs allowlisted read subcommands without a shell, pager, optional locks, or configured diff programs. |
| `agent_result` | – | – | ✓ | – | Stores collected Delegation and Review results, checkpoints, and Usage in the session once; repeated collection adds nothing. |
| `agent_cancel` | – | – | ✓ | – | Stops background Delegation Tasks and Reviews; repeated requests are harmless. |
| `ask_user` | ✓ | – | ✓ | – | Shows a form to the user. It records only form metadata outside the model context. |
| `consulting_run` | – | ✓ | – | ✓ | Sends the prompt to an external agent with web access that can run commands and change files in the selected directories. Saves a continuation handle in the session. |

## Current code-intelligence example

`packages/supi-code-intelligence` exposes exactly eight tools:

- `code_resolve`
- `code_inspect`
- `code_orientation`
- `code_graph`
- `code_find`
- `code_health`
- `code_refactor_plan`
- `code_refactor_apply`

Its main seams are:

- `src/tool/code_*/spec.ts` and `guidance.ts` — per-tool canonical metadata and prompt surface; `specs.ts`, `guidance.ts`, and `schemas.ts` aggregate and hold the shared schema vocabulary
- `src/session/` — Workspace code-intelligence session and typed workflows
- `src/tool/code_*/result.ts` with the shared core in `src/tool/result/assembly.ts` — canonical Tool result assembly
- `src/tool/code_*/markdown.ts` and TUI modules — presentation adapters
- `src/tool/register.ts` — Pi registration adapter

`code_orientation` replaced the old context/brief surfaces. `code_impact` and the older graph relation families are removed rather than aliased.

## Code-understanding package ownership

- `supi-code-intelligence` owns the model-callable `code_*` family and cross-substrate workflow policy.
- `supi-lsp` owns the semantic runtime and language-server lifecycle.
- `supi-tree-sitter` owns structural parser reuse.
- `supi-code-runtime` owns canonical capability contracts and workspace capability state.

Installing `@mrclrchtr/supi-code-intelligence` activates the public tools. The substrate packages remain library-only dependencies.

## Anti-patterns

Avoid:

- repeated public-name lists
- giant action switches with duplicated metadata
- hidden global lookup inside deep analysis code
- flat contradictory inputs with precedence
- provider or manager leakage through workflow outcomes
- markdown-first result construction
- TUI parsing markdown
- convention-derived classifications or absence claims
- forwarding-only modules and tests

## Adoption

Use this convention for new tool packages and when an existing package receives structural work. Do not add metadata machinery to a genuinely tiny one-tool package unless duplication has appeared.
