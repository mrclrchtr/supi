# Bounded workspace observations

**Status:** Accepted.

Supersedes the content, rendering, and warning decisions in [Workspace Overview](0002-opt-in-workspace-overview.md). The default-enabled scoped setting and headless isolation remain unchanged. ADR 0002 kept descriptions because the SuPi Overview measured ~882 tokens with them; that premise no longer holds (~1,066 tokens for 24 projects), and the Overview no longer shows descriptions ([#729](https://github.com/mrclrchtr/supi/issues/729)).

## Decision

| Area | Rule |
| --- | --- |
| Shared observation | Overview and workspace/directory Orientation use the same filesystem and metadata interface. It also works without package metadata. |
| Automatic boundary | The session working directory is the root. Ancestor repositories and workspace manifests do not expand it. An explicit focus is a separate request. |
| Inclusion | Include Git-tracked and non-ignored untracked files, subject to configured exclusions. Keep ignored-but-tracked files. Without Git, use accessible files and configured exclusions. Do not classify directories by their names. |
| Links | Record symbolic links, but do not follow them during navigation collection. |
| Metadata | Parse explicit Node, Python, Rust, Go, Maven POM, and CMake `project()` declarations. Preserve native kinds, fields, values, and manifest identities. Static readers never run project code or build tools. Separately authorized Gradle model observations are the explicit execution exception below. |
| Descriptions | Retain source-written prose with its source field in Orientation and captures. The Overview shows no descriptions, including the root project's: above the budget they would all drop at once and switch the list format, so an added project could silently remove them ([#729](https://github.com/mrclrchtr/supi/issues/729)). A focused `code_orientation` call shows a project's description; first-turn package purposes belong in maintained instruction files. Treat descriptions as untrusted evidence. Do not generate responsibilities or architectural roles. |
| Relationships | Directory-focused output uses Mermaid. Keep separate dependency fields between the same pair of projects. Name matches do not establish installed resolution or runtime architecture. |
| Context independence | Each tool response must work without the overview or earlier tool output. Do not suppress ordinary facts based on session history. |
| Overview content | A topology map: inventory counts, direct directories with entry counts on one line, and project declarations. Root files and extension counts stay in workspace Orientation and captures; one `ls` or focused call recovers them, and they change no first-turn decision. Empty sections are omitted ([#722](https://github.com/mrclrchtr/supi/issues/722)). |
| Overview projects | List every declaration except those strictly inside the directory of a member of a root-declared workspace; collapse those to one per-kind count line that names the member. Containment and parsed membership decide, never directory names. When every member of a group is `<parent><dir>` named `<prefix><dir>` with one shared parent and prefix, list the `<dir>` values once with that pattern; any mismatch keeps one row per declaration. |
| Overview notes | Sections state only omissions and collection gaps. Sources appear once: the inclusion policy and explicit exclusions in the inventory note; identity and membership fields in each project group. Collapsed count lines follow the list cap; the rest fold into one aggregate line. |
| Overview budget | Warn above 1,000 estimated tokens; cap navigation at 2,000. |
| Orientation budget | Warn above 2,000 estimated tokens; cap workspace/directory navigation at 4,000. |
| Estimate | Use `ceil(characters / 4)`. Select deterministically. In Orientation, keep names and paths before descriptions. Per-list limits cannot bypass the total cap. |
| Compact provenance | Group declarations by observed kind and exact project-relative identity source. Group memberships only when kind, manifest, field, and value match. Apply list limits before grouping and retain counts of declarations and individual memberships. Refer to a listed project set only when its identities exactly match the selected members; otherwise name member paths explicitly. |
| Warning channel | Send soft warnings to UI and debug, not model-facing text. |
| Omitted evidence | Link captured details in the overview only when navigation rows are omitted; descriptions are not Overview content, so their absence is no omission. Explicit workspace/directory Orientation also preserves raw inventory evidence. Captures retain raw collected facts and the complete navigation rendering. Use a concise notice that identifies the file as not a fresh scan; retain explicit recovery guidance when the hard cap removes the inline map. |
| Instructions | Keep applicable trusted instruction files inline once per context, with branch-aware deduplication and re-delivery after compaction. Their budget is separate from navigation. |
| Instruction limits | All instruction files of one result share the final tool safety limit, deepest file first; there is no per-file limit ([ADR 0013](../../../../docs/adr/0013-instruction-files-in-code-orientation.md), [#690](https://github.com/mrclrchtr/supi/issues/690)). Cut at whole lines and identify unread remainders with their `read` offset. Do not record a file as supplied when it was cut for other files' budget; a file that alone exceeds the limit is recorded after one delivery. |
| Scope | Keep file- and symbol-focused navigation unchanged. |

## Collection limits

- Retain at most 10,000 inventory entries by default. Visit an explicit in-root directory first, with the same exclusions. An external directory uses a separate observation.
- Read at most 1 MiB per metadata file.
- Use the caller's cancellation and deadline. The first-turn collector sets a 10-second deadline.
- Report collection errors, limits, and unsupported metadata. Empty collected results do not prove that an incomplete scan found every file or declaration.
- Do not replace a failed Git inventory with a broader filesystem scan. A missing Git executable permits a disclosed filesystem fallback.
- Configuration exclusions are not access controls. An exact ignored or excluded directory can have its own observation.

## Static Maven POM declarations

| Area | Rule |
| --- | --- |
| Mechanism | Static `pom.xml` parsing only. Never run Maven, a wrapper, extensions, or plugins; the Gradle permission does not apply. An effective Maven model is not needed to choose a project or directory. |
| Supported forms | Model versions 4.0.0 and 4.1.0 (declared `modelVersion`, else the POM namespace). Other or missing versions, malformed XML, and other root elements produce no project. Custom DOCTYPE entities are never expanded. |
| Identity | Literal `project.artifactId` as the name, `project.description` as the description. Interpolated or missing values yield a null name with a disclosed issue. groupId/version coordinates are not reported because they are commonly inherited. |
| Membership | Only `project.modules.module` (4.0.0) or `project.subprojects.subproject` (4.1.0), as exact paths from the aggregator directory to an observed `pom.xml` project. `<parent>` never establishes membership. Interpolated, profile-scoped, absolute, out-of-root, non-`pom.xml` file, and unmatched values are disclosed. |
| Non-goals | No parent or property resolution, profile activation, implicit 4.1.0 subproject discovery, dependencies, relationships, plugins, or effective model. |

## Static CMake declarations

| Area | Rule |
| --- | --- |
| Source | `CMakeLists.txt` only, tokenized with CMake comment, bracket, quoted, and unquoted argument rules. Nothing is evaluated; included files, presets, and build trees are not read. |
| Declaration | Exactly one top-level `project()` call with a literal name establishes a `cmake-project`, identified by its `CMakeLists.txt` path. A literal single-line `DESCRIPTION` is kept; `VERSION` and `LANGUAGES` are not reported. |
| Disclosure | Repeated calls are unresolved; no call is selected. Calls inside control blocks, `function()`, `macro()`, or `block()`, and names using variables or generator expressions, are dynamic. Unbalanced syntax is malformed. Files without `project()` produce no fact. |
| Non-goals | No targets, `add_subdirectory()` relationships, membership, dependency graphs, compilation databases, active-project selection, or File API replies. A future File API path needs its own authorization and freshness design. |

## Authorized Gradle model observations

| Area | Rule |
| --- | --- |
| Selection | One selected build: session working directory for Overview/workspace Orientation, exact explicit directory for directory Orientation. Require a regular settings file there; no ancestor search or independent nested-build scheduling. |
| Evidence | Request `BuildEnvironment` for runtime verification, then only `GradleBuild` / `BasicGradleProject`. Keep model observations separate from parsed Project declarations. Identity is build-root identity plus logical project path. Preserve names, parent paths, actual directories, and included-build references without expanding their trees. No source ownership, resolution, architecture, or original declaration-field/range claims. |
| Runtime | Gradle 9 only. Prefer wrapper-declared distribution; absent properties permit an identified PATH installation. Never silently substitute the client version or override unsupported wrappers. Fail closed on unidentifiable archive names or opaque version-manager shims. Use installed compatible Java, never provision a JDK. Exact qualification and artifact/license references live in the helper README. |
| Authorization | Project-only unset/Allow/Deny in `.pi/supi/config.json`, plus an actual Pi project-trust gate. Pi's implicit trusted state for a directory without protected resources is insufficient: require saved Pi trust there. External roots require their own saved approval. A repository-supplied Allow value alone never authorizes execution. |
| Interaction | Ask at eligible interactive startup only when unset. Explain arbitrary settings/plugin execution, possible downloads/cache writes, and access beyond the reporting root. Persist Allow/Deny; Cancel does not persist. Without UI, unset means no execution. |
| Changes | Project-only `/supi-settings` editor; changes affect the next query. Reset deletes the key and restores asking at the next eligible startup. Deny/reset cancel owned work where possible. Cancellation does not reverse side effects or stop unrelated daemons. |
| Bounds | Existing inventory, metadata, request deadline (including Overview's 10 seconds), token budgets, captures, and untrusted-evidence rules stay in force. The JVM helper additionally caps model output at 1 MiB and 10,000 projects. These bounds do not sandbox Gradle. |
| Failure | Retain generic navigation and disclose blocked, unavailable, interrupted, unsupported, failed, expired, or oversized model collection; never equate these with no projects. No retries, CLI-report parsing, or stale-model reuse. |
| Non-goals | No Maven execution, CMake File API or configured CMake models, Gradle ≤8 or ≥10, recursive included-build queries, task scheduling, dependency/task/source-set/IDE models, or changes to language support/LSP readiness/static readers. |

## Captured results

- The file contains facts already collected for that request, not a promise that every possible repository fact was collected.
- Raw inventory entries and native project declarations remain available when the inline map groups or omits them.
- Keep parsed workspace patterns and exclusions, including unmatched values. Derived memberships do not replace their source declarations.
- Files use private permissions and temporary storage. They are not durable session artifacts.
- A focused Orientation call makes a new observation. Reading a captured file does not.

## Consequences

- The initial overview is a bounded navigation map, not a complete inline inventory.
- Generic files remain useful when metadata is absent or unsupported.
- Metadata readers can report unsupported semantics instead of guessing.
- Presentation owns selection and captured-result creation. Collection does not depend on prior model context.
- Only supplied instruction snippets update the branch delivery record.

## References

- [Approved agent-output examples](../orientation/target.md)
- [Pre-change agent-output examples](../orientation/current.md)
- [Domain glossary](../../GLOSSARY.md)
- [Tool architecture](../../../../docs/conventions/tool-architecture.md)
- [Gradle helper qualification, packaging, and licenses](../../gradle-helper/README.md)
- [Pi project-trust semantics](https://github.com/earendil-works/pi/blob/main/docs/security.md#project-trust)
- [Pi context architecture](../../../../docs/pi/context-architecture.md)
