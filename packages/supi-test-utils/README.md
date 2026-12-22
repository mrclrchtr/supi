<div align="center">
  <a href="https://github.com/mrclrchtr/supi/tree/main/packages/supi-test-utils">
    <img src="https://raw.githubusercontent.com/mrclrchtr/supi/main/packages/supi-test-utils/assets/social-preview.png" alt="SuPi Test Utils" width="100%">
  </a>
</div>

# @mrclrchtr/supi-test-utils — Test helpers for SuPi extension packages

[![GitHub stars](https://img.shields.io/github/stars/mrclrchtr/supi)](https://github.com/mrclrchtr/supi/stargazers)

Lets SuPi tests load an extension against a mock Pi API, call its handlers and tools, assert themed render output, and run tools through a real offline Pi session, without local mock factories in each package.

| | |
|---|---|
| For | SuPi maintainers who write tests in this repository, through TypeScript entry points. |
| Context cost | None. Only tests and development tools load it. |
| Needs | Vitest. Pi (`@earendil-works/pi-coding-agent`, `pi-ai`) as optional peer dependencies for the session helpers; Git for `./git` |
| Status | Private workspace package (`"private": true`). Not published to npm and not installed by Pi users. |

## Install

Add it as a workspace dev dependency of the package whose tests use it, then run `pnpm install`:

```json
"devDependencies": {
  "@mrclrchtr/supi-test-utils": "workspace:*"
}
```

Use it with the [testing convention](../../docs/conventions/testing.md).

## Entry points

| Subpath | Use it to | Main exports |
|---|---|---|
| `.` and `./api` | Test extension wiring, handlers, tools, and render tone | `createPiMock()`, `makeCtx()`, `getHandler()`, `getHandlerOrThrow()`, `getTools()`, `getTool()`, `createMarkedTheme()`, `ToolDef`, `MakeCtxOptions`, `MarkedTheme` |
| `./background` | Test an extension that starts Agent Runs in child SDK sessions | `backgroundHarness()`, `controlledSession()`, `controlledUsage`, `testModelContext()` |
| `./renderer` | Resolve Pi renderers and a dark theme in a disposable offline session without executing a tool | `withOfflineRenderer()` |
| `./session` | Run tools through Pi's full prompt path with a scripted provider | `createOfflineSession()` |
| `./git` | Create Git repositories for tests that start Git processes | `git()`, `useRepositoryTemplate()`, `repositoryTemplate()`, `lockReasons()`, `deadPid()` |

`./background`, `./renderer`, `./session`, and `./git` are separate subpaths, so tests that do not need the Pi SDK or Git do not load them. They depend on no other SuPi package.

## `createPiMock()`

Use this when you test extension wiring. The mock is typed as `ExtensionAPI`, so you pass it without a cast.

```ts
import { createPiMock } from "@mrclrchtr/supi-test-utils";

const pi = createPiMock({ sessionName: "my-session" });
myExtension(pi);

expect(pi.handlers.has("session_start")).toBe(true);
expect(pi.tools.length).toBe(1);
await pi.emit("session_start", {}, makeCtx());
```

Captured state: `handlers`, `commands`, `tools`, `renderers`, `entryRenderers`, `toolRenderers`, `entries`, `messages`, `shortcuts`, and `execCalls`. Helpers: `emit(event, ...args)`, `getHandlers(event)`, `getCommandHandler(name)`, `getShortcutHandlers(key)`, and `getExecCalls()`. `pi.events` is a working event bus.

Contracts:

- `handlers` maps each event to an **array** of handlers. Use `getHandlerOrThrow()` instead of `handlers.get(event)?.[0]`.
- `commands` stores the full spec (`{ handler, description }`). `getCommandHandler(name)` returns only the handler.
- `tools` is `unknown[]`. Use `getTools()` or `getTool()` for typed access.
- `exec()` records the call and returns `{ code: 0, stdout: "", stderr: "" }`.

## `makeCtx(overrides?, options?)`

Use this when you call handlers directly.

```ts
import { makeCtx } from "@mrclrchtr/supi-test-utils";

const ctx = makeCtx({ cwd: "/other" });
await handler("args", ctx);
```

The default context has `cwd: "/project"`, `mode: "tui"`, a `model`, a mocked `ui`, `sessionManager.getBranch()`, `getContextUsage()`, `getSystemPrompt()`, and `isProjectTrusted()` (returns `true`).

`overrides` replace top-level keys, so passing `ui` replaces the whole `ui` object. To change one member, mutate it after creation: `ctx.ui.getEditorText = vi.fn(() => "text")`.

Pass `{ theme: "marked" }` to style `ctx.ui.theme` with `createMarkedTheme()`, so a test can assert colors such as a themed `setStatus` text (`[accent]on[/accent]`). The default theme returns text unchanged.

## Handler and tool helpers

These helpers fail with a clear error when a registration is missing, so tests need no non-null assertions:

```ts
import { getHandlerOrThrow, getTool } from "@mrclrchtr/supi-test-utils";

const handler = getHandlerOrThrow(pi, "message_end");
await handler(event, ctx);

const tool = getTool(pi, "web_docs_search");
await tool.execute("tc-1", { libraryName: "react" }, undefined, undefined, ctx);
```

`getHandlerOrThrow()` returns the first handler for the event. `getHandler()` returns `undefined` instead of throwing. `getTools()` returns all registered tools as `ToolDef[]`.

## `createMarkedTheme()`

Use this when a render test must check tone, not only text. A plain test theme (`fg: (_color, text) => text`) discards the color, so it cannot catch a zero count rendered in success color.

```ts
import { createMarkedTheme } from "@mrclrchtr/supi-test-utils";

const theme = createMarkedTheme();
theme.fg("success", theme.bold("0")); // "[success][bold]0[/bold][/success]"

const output = renderResult(result, options, theme as never, undefined).render(200).join("\n");
expect(output).toContain("[muted]none checked");
expect(output).not.toContain("[success]");
```

Keep the plain theme for tests that only assert text. Use the marked theme where tone carries meaning, such as diagnostics, status, or errors. Markers add width, so render at a generous width.

## Background harness

`@mrclrchtr/supi-test-utils/background` tests an extension that starts child SDK sessions at the seam the parent observes: registered tool handlers, controlled child sessions, parent turn boundaries, and a real parent `SessionManager` that stores tool results.

The harness has no owner policy. The test passes the extension under test and calls its tools by name:

```ts
import { backgroundHarness } from "@mrclrchtr/supi-test-utils/background";

const sdk = vi.hoisted(() => ({ createAgentSession: vi.fn(), createAgentSessionRuntime: vi.fn() }));
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-coding-agent")>()),
  ...sdk,
}));

const harness = await backgroundHarness({ sdk, extension: ownerExtension });
const started = await harness.invoke("owner_run", { prompt: "Inspect one" });
harness.child("Inspect one").finish("Done");
await harness.close();
```

- `invoke(name, params, options?)` stores the assistant tool call, runs the extensions' `tool_result` handlers like Pi, stores the patched tool result, and ends the parent turn once no invocation is in flight. Pass `{ persist: false }`, `{ endTurn: false }`, or a `resultHook` to model other Pi paths.
- `beginParent()` / `endParent(aborted?)` / `deliverQueued()` model a running parent turn, its settlement, and delivery of queued custom messages through the extension's `context` handler.
- `replaceSession()`, `reopenParent()`, and `openParent(manager)` shut down and restart the parent session.
- `children` and `child(key)` expose controlled sessions; `finish()`, `fail()`, `failProvider()`, and `holdDisposal()` drive a child. `holdNextStartup()` pauses the next child creation.
- Options: `childPrompt` maps a `child(key)` lookup to prompt text, `prepare` writes files into the temporary agent directory before the extension loads, and `persistentParent` stores the parent session on disk.
- Every controlled child bills `controlledUsage`. `testModelContext()` returns the neutral parent context with one authenticated test model; tests that call tools without the harness can use it too.

Keep owner fixtures, such as profiles, task shapes, and Agent Run Registry access, in the owner's test helpers; read shared state from `harness.pi`.

## Offline session

`@mrclrchtr/supi-test-utils/session` runs tools through Pi's full prompt path: `before_agent_start`, the prompt and tool loadout with codemode's `prepareLoadout`, the recorded transcript system messages, and tool hooks. `session.agent.prompt()` skips that path; the `noAgentPromptBypass` Biome plugin reports it in tests.

```ts
import { createOfflineSession } from "@mrclrchtr/supi-test-utils/session";

const offline = await createOfflineSession({ extensionFactories: [extension] });
try {
  const result = await offline.runScript("return await tools.my_tool({});");
  const direct = await offline.callTool("my_tool", {}, { onRequest: (context) => requests.push(context) });
} finally {
  await offline.dispose();
}
```

Pi's codemode extension is always loaded and active. `cwd` defaults to a temporary directory that `dispose()` removes, and `agentDir` defaults to `cwd`. `settings` are merged over the defaults (codemode on, no compaction, no retry). The faux provider reports token usage, so code that reads usage sees values.

## Git fixtures

`@mrclrchtr/supi-test-utils/git` creates repositories for tests that start Git processes. Building a repository takes about ten Git processes; copying one takes a few milliseconds, so build a template once per test file and copy it for each test:

```ts
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, repositoryTemplate } from "@mrclrchtr/supi-test-utils/git";

const copyRepository = repositoryTemplate(); // module level: one commit, tracked.txt = "base\n"

it("reads the branch", () => {
  const cwd = mkdtempSync(join(tmpdir(), "repo-"));
  copyRepository(cwd);
  expect(git(cwd, "rev-parse", "--abbrev-ref", "HEAD")).not.toBe("");
});
```

- `useRepositoryTemplate(build)` builds a custom template on first use; `build` returns facts, such as commit hashes, that each copy returns. Every copy has the same commit hashes. The template is removed after the file's tests.
- `git(cwd, ...args)` runs Git and returns trimmed standard output.
- `lockReasons(cwd)` returns worktree lock reasons by canonical path; `deadPid()` returns the PID of a process that has exited, for stale lock owners.

## Mocking guidance

When mocking `@mrclrchtr/supi-core`, mock the subpath that the code under test imports (the package root is not exported), and prefer `importOriginal` so new runtime exports do not break older tests:

```ts
vi.mock("@mrclrchtr/supi-core/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mrclrchtr/supi-core/settings")>();
  return {
    ...actual,
    defineConfigSettings: vi.fn((options) => options),
    registerSettings: vi.fn(),
  };
});
```
