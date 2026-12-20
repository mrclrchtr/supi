# Pi Extension Tool Guidelines

Checklist for designing, registering, and improving model-callable tools in Pi extensions. Two goals: the model can select and use the tool correctly, and the tool consumes as little model context as possible.

- Context mechanics and costs (billing tiers, free channels, cache breaks): `context-architecture.md`.
- Baseline tool API: `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` — the primary source for mechanics, not restated here (§3 of `context-architecture.md` is the index).
- SuPi package internals (spec/guidance modules, result assembly): `../conventions/tool-architecture.md`. Transcript rendering: `../conventions/tool-rendering.md`.

## `description` vs `promptSnippet`

`description` and `promptSnippet` use different model-input channels. A snippet can summarize part of a description, but it cannot replace the description.

| Field | Model-facing destination | Presence | What to write |
| --- | --- | --- | --- |
| `description` | Pi puts it in the active provider tool definition (`context.tools`; usually the provider `tools` field). Pi does not copy it into the default `Available tools` list. | Required by `ToolDefinition`. Pi does not send the definition while the tool is inactive. | Write the compact selection contract: the caller-visible outcome, why and when to select the tool, and only the non-obvious constraints that can change selection or safe use. Put exact argument mechanics in the parameter schema. |
| `promptSnippet` | Pi puts it in the default system prompt under `Available tools`. The format is `- <tool name>: <snippet>`. | Optional. Only an active tool with a non-empty snippet appears. Omission does not remove an active provider tool definition. | Write one short capability phrase. Add one distinguishing qualifier only when it improves selection. Do not put detailed rules or a second schema here. |
| `promptGuidelines` | Pi puts it in the default system prompt under `Guidelines` as flat bullets. | Optional and active-only. Pi does not add it when a custom system prompt replaces the default prompt. | Write optional routing, ordering, or execution reminders. Tool use must remain correct and safe when these reminders are absent. Name the tool in every bullet. |

Use these rules:

- `description` is the required selection contract.
- `promptSnippet` is an optional one-line catalog entry.
- `promptGuidelines` contains optional active-only reminders.

`description` does not create an `Available tools` entry. An active tool can have a description and schema without a snippet. A custom system prompt does not change the active provider tool definitions. It omits the default `Available tools` and `Guidelines` sections. Add these optional sections to the custom prompt only when they are necessary.

Example prompt fields:

```typescript
const searchToolFields = {
  description:
    "Search file contents for a pattern. Return matching lines with file paths and line numbers. Respect .gitignore and report truncation.",
  promptSnippet: "Search file contents for patterns (respects .gitignore)",
};

const consultationToolFields = {
  description:
    "Consult an external agent for an independent second opinion before a hard-to-reverse design decision or after two failed attempts at one problem. It is slow and costly; skip it for routine work.",
};
```

The search snippet summarizes the main capability. The consultation description states the caller-visible capability, the concrete moments to select it, and the cost that argues against routine use. Its provider and permission controls do not belong in the description unless they change tool selection or a required safety decision.

## Content Budget and Placement

Context surfaces bill differently (`context-architecture.md#2-cache-lifecycle-and-billing-tiers`). Code ownership of each channel (which module holds which surface): `../conventions/tool-architecture.md` § Context channel ownership.

| Surface | Model-facing placement | Cost and budget |
| --- | --- | --- |
| `description`, parameter schemas | Active provider tool definitions | Paid model input when the tool definition is sent; exact cache placement is provider-specific. Keep the contract selection- and call-sufficient. |
| `promptSnippet` | Default system prompt, `Available tools` | Paid model input only when the tool is active and the default prompt uses it. Keep it to one line. |
| `promptGuidelines` | Default system prompt, `Guidelines` | Paid model input only when the tool is active and the default prompt uses it. Keep it to high-value bullets. |
| Result `content` | Tool-result messages | Tier 2: full once when appended, cached after, re-paid on misses. Keep it decision-sufficient. |
| `structuredContent` | Native programmatic result, including codemode | Not direct tool-result model text. A script's selected output becomes model-facing content. |
| `details`, `appendEntry`, spill files | Extension state and files | Free — never sent to the model (`context-architecture.md#1-what-extensions-pay-for--and-what-is-free`). |

### Decision-first placement

Design model-facing text from the calling agent's next decision. Give each fact one authoritative home at the narrowest surface that can answer that decision.

| Calling-agent decision | Authoritative surface | Information |
| --- | --- | --- |
| Should I call this tool? | Tool `description` | Caller-visible outcome, selection cases, and critical routing or safety facts. |
| Which input branch or shape do I need? | Schema structure and the nearest object description | Branch purpose, defaults, and cross-field rules that the structure cannot express. |
| What value belongs in this field? | Leaf parameter description | Non-obvious meaning or format not clear from the name, type, and schema constraints. |
| What do I do after the call? | Result `content` | Answer, warning, omission, and next action needed for the following decision. |
| Does the model need this fact? | `details`, state, spill files, or human docs when the answer is no | Implementation, diagnostics, durable evidence, and bulk data. |

A short snippet can summarize the tool capability. It does not become a second fact home. Model-facing text must describe the caller's decision, not the extension's internal workflow.

Placement rules:

1. **Pre-call facts** belong in `description`, the parameter schema, or optional prompt metadata.
   - Put the caller-visible outcome and why and when to select the tool in `description`.
   - Add a precondition, side effect, limit, routing rule, ordering rule, or safety rule to `description` only when it can materially change selection or safe use.
   - Put exact fields, enum values, cardinality, ranges, object structure, and parameter-local rules in the parameter schema.
   - Put one short capability summary in `promptSnippet`.
   - Put only noncritical routing, ordering, or execution reminders in `promptGuidelines`.
   A snippet can summarize the main capability. Human docs can restate behavior without copying model-facing text.
2. **Post-call facts** — what the model needs after calling — go in result `content`, decision-first: answer and totals before evidence, compact formats (paths, counts, IDs) over dumps.
3. **Everything the model does not read** goes to free channels: `details` for state, evidence, and diagnostics (zero cost, durable, drives UI and state reconstruction); spill files for bulk output — `content` carries a short preview plus the path.
4. Do not duplicate bulk output unnecessarily. Text, script data, and UI details may intentionally project overlapping canonical facts for different consumers; maintain one collection/assembly policy, not independent fact reconstruction. Avoid boilerplate input echoes; retain input context only when needed to interpret evidence. Return handles and pointers instead of data the model can re-query.
5. Progressive disclosure: keep always-on guidance selection-sufficient; rare usage detail belongs on demand (result pointers, skills, docs), not in the prefix.

## Naming

Pi built-in tools occupy the shared tool namespace: `read`, `write`, `edit`, `bash`, `grep`, `find`, `ls`. Registering the same `name` replaces the built-in.

SuPi naming rules:

- Lowercase snake_case.
- No `supi_` prefix in tool names. Slash commands keep the `supi-` prefix because they share one namespace with Pi core commands; tool names do not need it.
- Use a domain prefix only for a family of related tools (`code_*`, `web_*`, `review_*`). Single tools use flat names (`debug`, `agent_run`, `cache_forensics`, `context_report`, `ask_user`).
- Never reuse a Pi built-in name unless you intend to replace that built-in.

## Registration Shape

Definition fields, canonical example, `prepareArguments`, `StringEnum`, `executionMode`, and `renderShell`: `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` § Custom Tools and § Tool Definition.

SuPi additions:

- Use `defineTool()` for standalone constants, arrays, or SDK `customTools` where contextual typing would otherwise widen params. Inline `pi.registerTool({ ... })` infers parameter types.
- Built-in overrides: match the built-in result shape including `details`, or built-in UI/session logic breaks. Renderers inherit per omitted slot, but `promptSnippet`/`promptGuidelines` do **not** — redefine them intentionally (official: § Overriding Built-in Tools).

## Model-Facing Guidance

Mechanics of `description`, `promptSnippet`, and `promptGuidelines`: `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` § Custom Tools and § Tool Definition. The model-facing destinations are source-verified in installed Pi `dist/core/system-prompt.js` and `dist/core/agent-session.js`. Installed `@earendil-works/pi-ai` `dist/api/*` modules build the provider tool definitions.

### Tool `description`

- A `description` is required on every `ToolDefinition`.
- Start with the caller-visible outcome. State why and when the model should select the tool.
- Add a non-obvious pre-call constraint only when its omission can cause a wrong tool choice, an invalid call, an unsafe decision, or a material surprise.
- Keep critical cross-tool routing and ordering rules in the description. Tool use must remain correct when optional prompt metadata is absent.
- Keep exact fields, enum values, cardinality, ranges, and parameter-local rules in the parameter schema. The description can summarize an input only when the summary improves selection.
- Keep post-call evidence, provenance, omissions, warnings, and next actions in result `content`, at the point where the model needs them.
- Describe the capability rather than its implementation. Omit provider names, binaries, protocols, storage, permission mechanisms, and internal lifecycle facts unless one changes selection, trust, cost, or safe use.
- Do not copy human-facing security or operational notes into the description only because they are important. Include them only when the calling model must use them before the call.
- Prefer the one-sentence form: `<verb> <caller-visible outcome> for <selection cases>.`
- Prefer provider-neutral wording when provider identity does not matter to the caller. This wording does not require a provider abstraction; the tool name and schema can remain provider-specific.
- Apply the deletion test to each sentence: if its removal does not change selection, argument validity, or a required safety decision, delete it.
- Pi sends the description with the provider tool definition. It does not send `promptSnippet` or `promptGuidelines` in that definition.

### `promptSnippet`

- Add it when the tool should appear in the default `Available tools` list.
- Write one short, noun-led or verb-led capability phrase. Add one short qualifier only when it improves selection.
- Omit the tool name. Pi adds it as `- <tool name>: <snippet>`.
- Do not put preconditions, edge cases, ordering rules, parameter syntax, or output details here. Pi converts whitespace to one line and omits an empty value.
- Omit it for a rarely used or lazily loaded tool when activation must not change the default system prompt. The active provider definition still contains its `description`.

### `promptGuidelines`

- Use this field only for optional active-tool routing, ordering, or execution reminders.
- Tool use must remain correct and safe when a guideline is absent. Put critical selection and safe-use facts in `description` or the parameter schema.
- Every bullet must name the tool because Pi adds the bullets without a tool heading. For example: `Use my_tool when ...`.
- A parameter reminder must also name the tool. For example: `Pass refresh: true to code_health to recover stale diagnostics`.
- Pi omits guidelines for inactive tools and does not add them automatically to custom system prompts.

### All model-facing fields

- Keep model-facing text concise, concrete, and information-dense. Omit low-value hints.
- Pi sends a description when it sends the active provider tool definition. Pi adds snippets and guidelines only to the default system prompt.
- When Pi uses the default prompt, activation with `promptSnippet` or `promptGuidelines` changes prefix bytes. This can invalidate the provider cache. Activation without these fields does not add tool-specific prompt text. Therefore, it does not necessarily change prefix bytes.

## Parameters

Schema basics (TypeBox `Type.Object`, `Type.Optional`, and JSON Schema validation): `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` § Tool Definition and § Tool parameter schemas and TypeBox.

SuPi rules:

- Use `Type.Enum(values, { type: "string", ...options })` from `typebox` for string enums. This preserves the provider-compatible `{ type: "string", enum: [...] }` shape and TypeBox `Static` inference. The published `pi-ai` `StringEnum` returns a `pi-schema` schema; Pi's extension-only compatibility mapping does not apply to standalone TypeScript or tests.

- Parameter schemas are paid model input when the provider sends the tool definition. Cache placement is provider-specific.
- Let machine-readable constraints carry required or optional status, cardinality, numeric or string bounds, enums, patterns, and object shape. Add prose only when the consequence is not clear and can change a valid call.
- Give a leaf field a description only when its name, type, constraints, and parent description are not enough to select a correct value.
- Put a rule shared by sibling fields once on their nearest common object description. Put a cross-field rule on the description of the input choice it constrains; use a common object only when the rule constrains multiple choices.
- A root parameter-schema description does not replace the required tool `description`. Omit the root description when it only repeats the tool outcome.
- Source-level reuse does not reduce wire size. A reused schema helper is serialized at every use, including its description. Move shared prose to the nearest common parent when this keeps the meaning clear.
- Keep descriptions caller-facing. State what an input selects or means, not how the extension processes it.
- Keep the public schema current. Do not add deprecated fields solely for old sessions; use `prepareArguments(args)` as the only legacy/resume shim. It may also decode an argument a model sent in the wrong encoding, such as a nested object as a JSON string, when the decoded value is still validated against the schema.
- Export a custom tool input type when other extensions/events need typed `isToolCallEventType<"tool", Input>()` checks.

### Schema description audit

1. Serialize the complete `parameters` object that the provider receives. Imported, spread, and reused schemas can add repeated descriptions that are not obvious in one source file.
2. List every description by schema path and size. Character counts are a stable comparison proxy; provider token counts vary.
3. For each fact, identify the calling-agent decision that it changes. Delete facts already clear from schema structure. Move remaining facts to their narrowest authoritative surface.
4. Verify moved and shortened claims against runtime validation and tests. Keep the schema call-sufficient, not implementation-complete.
5. Test the serialized wire shape and critical semantics after the edit. Prefer structural and concept assertions to full prose snapshots unless exact wording is part of the contract. Source typing alone does not prove that the provider schema is complete.

## Execution and Results

Contract, throw-for-failure semantics (`isError: true`), `onUpdate` streaming, `signal` handling, `ctx.hasUI` vs `ctx.mode`: `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` § Custom Tools.

SuPi rules:

- `content` is the readable direct-call result; `structuredContent` is the allowlisted native script contract; `details` is the durable UI/state contract. `details` is not automatically exposed to scripts or sent to the model. Do not copy UI details wholesale into script data.
- Pi stores `content` and `details` in the session, not `structuredContent`. Rebuild UI and state from `details` after reload. Test streamed `onUpdate` results against the registered output schema as well as final results.
- For data tools, register `outputSchema` and return matching JSON-serializable `structuredContent` on every returned final-result branch, including corrective outcomes. Pi's default codemode route selects structured data for tools with an output schema, and text for tools without one. Pi does **not** validate output schemas at runtime: test actual registered-tool execution against the registered schema and JSON round-tripping. Verify real codemode routing separately; schema checks alone do not test adapters or hooks.
- Size the `outputSchema` for codemode. `describeTool()` and every `searchTools()` hit return the tool's TypeScript declaration, and Pi renders the output type in full; `api()` shows the whole signature for a tool looked up by name and outputs two levels deep in namespace and search listings: input types fall back to `unknown` above 16,000 characters, output types have no cap. Local `$ref`s are expanded inline, so `$defs` save nothing, and every union variant is printed with all its fields. Merge variants that share most fields into one object with a discriminant enum and optional fields, each described with the `kind` it belongs to; nest an object reached from several places once rather than repeating it per variant. The `resolves to` line that codemode `on` appends to the description of every declared tool that resolves to a value lists field names: one level of nested object fields for an object schema, and the top-level fields of every variant for a union. It falls back to the whole type when a variant is not a plain object, for example a union nested in a union, so keep a root union flat. The `codemode` column of `prompt-cost.mjs` measures that line, `--json` prints it as `codemodeText`, and `pnpm declarations:check` fails when it exceeds 700 characters for a workspace tool. Measure the `declaration` column of `node scripts/prompt-cost.mjs` before and after; `node scripts/declaration-size.mjs <module> <export>` shows which property paths carry the size. `pnpm declarations:check` (part of `check`/`check:ai` and CI) fails when a workspace tool's declaration exceeds 20,000 characters.
- Build text, script data, and UI details from canonical collected/assembled facts. Never parse Markdown or table cells to reconstruct evidence. Allowlist public fields, excluding providers, caches, authority, credentials, and private synchronization/session state.
- Keep list selection, collection limitations, and text/UI-preview limits independent. Text shortening must not silently shorten script lists; counts and omission metadata must describe the representation they accompany. Complete returned lists do not establish complete collection. Document path and coordinate conventions.
- Preserve failure routing: corrective invalid input and valid empty outcomes may return typed data; real execution/capability failures and cancellation throw. Use `isError: true` only when a genuine returned failure needs structured data; do not add failure branches solely to exercise it.
- Audit parent and child adapters and `tool_result` hooks. Pi drops `structuredContent` when a hook replaces `content` without also replacing `structuredContent`; redaction must update both. A hook that only observes a result should return nothing. Preserve `details` fields used for state and recovery.
- Shape results decision-first: answer/totals before evidence; totals instead of full lists when counts suffice; handles and next-step pointers instead of re-derivable data; bulk output to a spill file with preview + path in `content`.
- Valid empty outcomes (for example, no matches) return success. Throw only for real failures or capability-unavailable conditions.

## Output Size

Pi does not automatically truncate custom tool output. Truncation helpers and defaults (`truncateHead`/`truncateTail`, `DEFAULT_MAX_LINES = 2000`, `DEFAULT_MAX_BYTES = 50KB`, truncation notice + full-output path): `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` § Output Truncation.

SuPi rules:

- Mention a truncation limit in `description` only when it changes tool or input selection. Omit Pi's standard 2,000-line and 50 KB limits from descriptions.
- Prefer spill files over large inline output: `content` carries preview + path only (Tier 2 economy), full data stays on disk.
- `tool_result` handlers that shrink history should move noise to `details` rather than delete information.

## Paths and File Mutation

- For path params, strip a leading `@` and resolve relative paths from `ctx.cwd`:

```typescript
import { resolve } from "node:path";

const normalizePathArg = (path: string) => (path.startsWith("@") ? path.slice(1) : path);
const absolutePath = resolve(ctx.cwd, normalizePathArg(params.path));
```

- File-mutating tools participate in the shared per-file queue: `withFileMutationQueue()` semantics, `realpath()` canonicalization, and parallel-execution context: `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` § Custom Tools. Wrap the whole read-modify-write window with the resolved absolute path.

## State and Session Safety

- Branch-aware tool state belongs in tool-result `details`, reconstructed from `ctx.sessionManager.getBranch()` on `session_start` and `session_tree`: `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` § State Management.
- Use `pi.appendEntry(customType, data)` for extension state that should persist but never reach the model.
- Do not rely on long tool `content` for durable state: compaction summary serialization truncates tool results to 2,000 characters (official: `node_modules/@earendil-works/pi-coding-agent/docs/compaction.md` § Message Serialization). `details` survives intact and unbilled.

## Rendering and TUI Rules

Slots (`renderCall`/`renderResult`), required option handling (`isPartial`, `expanded`, `context.isError`), fallbacks, and best practices: `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` § Custom Rendering. SuPi transcript conventions (collapsed/expanded states, `details` contract): `../conventions/tool-rendering.md`.

SuPi additions:

- Built-in overrides inherit omitted `renderCall`/`renderResult` per slot from the built-in renderer (official: § Overriding Built-in Tools).
- `renderShell: "self"` strips Pi's Box (background, padding) entirely — the tool must provide its own framing. Avoid unless the tool needs full-screen control.
- Custom components follow `node_modules/@earendil-works/pi-coding-agent/docs/tui.md`: each rendered line fits `width`; implement `invalidate()`; rebuild cached themed strings on invalidation.

## Built-ins, Dynamic Tools, and Events

- To wrap built-ins, delegate to `createReadTool`, `createBashTool`, `createEditTool`, `createWriteTool`, etc. Use operations interfaces for remote/sandbox execution; use `createLocalBashOperations()` for `user_bash`; use `createBashTool(..., { spawnHook })` to adjust command/cwd/env before execution. `createBashTool` applies `commandPrefix` **before** `spawnHook`; strip the prefix manually if the hook needs the raw command.
- Registration timing, `pi.setActiveTools()` / `getActiveTools()` / `getAllTools()`, `tool_call` blocking/input mutation, `tool_result` patching: `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` (§ Custom Tools, § Dynamic Tool Loading, § Tool Events).
- **Activation decision:** keep the always-on active set minimal. Rarely needed tools use the loader pattern with additive activation. Lazy tools rely on their provider-level `description` after they load. They omit `promptSnippet` and `promptGuidelines`. A tool that activates once at session start after an availability check, such as `consulting_run`, is not a lazy tool and may ship prompt metadata: its activation is already one tool transition, and the prompt change joins it. Deferred-native models keep the initial prefix stable. The fallback can break it.
- New definitions added mid-session are Tier-2 additions for deferred-native models. On the fallback path, they re-bill with the full tool list.

## Shipping Checklist

- [ ] Name follows the Naming rules: snake_case, no `supi_` prefix, no unintended built-in replacement.
- [ ] `description` states the caller-visible outcome and why and when to select the tool.
- [ ] Every additional description sentence can change selection, argument validity, or a required safety decision.
- [ ] Description wording is provider-neutral unless provider identity changes selection, trust, cost, or safe use.
- [ ] All critical cross-tool routing and ordering rules remain correct without optional prompt metadata.
- [ ] `promptSnippet` is present only if the tool should appear in the default `Available tools` list. It is one short capability phrase and does not repeat the tool name.
- [ ] `promptGuidelines` contains only optional active-tool reminders. Every bullet explicitly names the tool.
- [ ] Each detailed model-facing fact has one authoritative field. A snippet only summarizes the main capability.
- [ ] Model-facing guidance is concise, information-dense, and omits low-value hints.
- [ ] Result `content` holds only what the model must read; evidence, state, and bulk output live in `details` or spill files.
- [ ] Overlapping text, script, and UI facts derive from canonical assembly; no Markdown parsing or wholesale copying of private UI details.
- [ ] Data tools declare `outputSchema`; all returned final outcomes match it and JSON-round-trip in registered-execution tests. Real codemode-route tests verify adapters/hooks separately.
- [ ] Output-schema union variants that share most fields are one object with a discriminant and optional fields; a changed schema reports its `prompt-cost.mjs` `declaration` size before and after.
- [ ] Script list limits and counts remain independent of text/UI preview limits; public paths and coordinate conventions are documented.
- [ ] Parameter prose does not restate required status, bounds, enums, patterns, or object shape unless a non-obvious consequence changes a valid call.
- [ ] Shared parameter rules live once on the nearest common object; leaf descriptions contain only leaf-specific meaning.
- [ ] The complete serialized schema was checked for repeated descriptions, and its wire shape has a test.
- [ ] Important parameters have descriptions; string enums use TypeBox `Type.Enum` with `type: "string"`; schemas stay compact.
- [ ] `prepareArguments()` is only a legacy compatibility shim or an encoding decoder; it never accepts a shape the schema rejects.
- [ ] `execute()` honors `signal`, streams progress when useful, and throws for real failures.
- [ ] Long output is truncated with a clear truncation notice, or spilled to a file with path + preview.
- [ ] Path tools normalize leading `@` and resolve from `ctx.cwd`.
- [ ] File-mutating tools queue the full mutation window with `withFileMutationQueue()`.
- [ ] Stateful tools persist branch-aware state in `details` and reconstruct on session events.
- [ ] UI-backed tools guard `ctx.hasUI` / `ctx.mode` correctly.
- [ ] Order-dependent tools use `executionMode: "sequential"`.
- [ ] Built-in overrides intentionally preserve or replace prompt metadata, rendering, and result shape.
- [ ] Custom renderers handle partial, expanded, error, width, and invalidation behavior.
- [ ] Activation set is stable; lazy tools omit prompt metadata and load additively.
