import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { completedCodeQuery } from "@mrclrchtr/supi-code-runtime/api";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { fileToUri } from "@mrclrchtr/supi-core/path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileChangeType } from "../../src/config/types.ts";
import { LspManager } from "../../src/manager/manager.ts";
import { findWorkspaceSymbolWarmTargets } from "../../src/manager/manager-workspace-symbol.ts";
import {
  workspaceSymbolCollectionResult,
  workspaceSymbolCoverageGap,
} from "../../src/manager/workspace-symbol-collection.ts";
import { createAutomaticLspPathPolicy } from "../../src/workspace-path-policy.ts";

const tempDirs: string[] = [];

function makeTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "lsp-workspace-symbol-"));
  tempDirs.push(root);
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "test" }));
  const sourceFile = join(root, "src", "index.ts");
  mkdirSync(dirname(sourceFile), { recursive: true });
  writeFileSync(sourceFile, "export const Widget = 1;\n");
  return root;
}

afterEach(() => {
  resetDebugRegistry();
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function getClients(manager: LspManager): Map<string, unknown> {
  return (manager as unknown as { clients: Map<string, unknown> }).clients;
}

describe("findWorkspaceSymbolWarmTargets", () => {
  it("prefers nested marker roots before broader package markers", () => {
    const root = makeTempRoot();
    const packageRoot = join(root, "packages", "feature");
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ name: "feature" }));
    writeFileSync(
      join(packageRoot, "tsconfig.json"),
      JSON.stringify({ extends: "../../tsconfig.json" }),
    );
    mkdirSync(join(packageRoot, "src"), { recursive: true });
    writeFileSync(join(packageRoot, "src", "feature.ts"), "export const feature = 1;\n");

    const targets = findWorkspaceSymbolWarmTargets(root, ["tsconfig.json", "package.json"], ["ts"]);

    expect(targets[0]).toEqual({
      projectRoot: packageRoot,
      file: join(packageRoot, "src", "feature.ts"),
    });
  });

  it("tries source directories before root config files and dotfiles", () => {
    const root = makeTempRoot();
    writeFileSync(join(root, ".tool.cjs"), "module.exports = {};\n");
    writeFileSync(join(root, "knip.config.ts"), "export default {};\n");

    expect(
      findWorkspaceSymbolWarmTargets(root, ["package.json"], ["ts", "cjs"]).map((t) => t.file),
    ).toEqual([
      join(root, "src", "index.ts"),
      join(root, "knip.config.ts"),
      join(root, ".tool.cjs"),
    ]);
  });

  it("does not select a built-in or configured excluded warm file", () => {
    const root = makeTempRoot();
    rmSync(join(root, "src"), { recursive: true, force: true });
    for (const relativePath of [
      ".cache/cached.ts",
      ".pi/npm/private.ts",
      "configured/drop.ts",
      ".storybook/eligible.ts",
    ]) {
      const file = join(root, relativePath);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "export {};\n");
    }
    const policy = createAutomaticLspPathPolicy(root, ["configured/"]);

    expect(findWorkspaceSymbolWarmTargets(root, ["package.json"], ["ts"], { policy })).toEqual([
      { projectRoot: root, file: join(root, ".storybook", "eligible.ts") },
    ]);
  });

  it("selects a repository-negated warm file", () => {
    const root = makeTempRoot();
    rmSync(join(root, "src"), { recursive: true, force: true });
    mkdirSync(join(root, "generated"), { recursive: true });
    writeFileSync(join(root, ".gitignore"), "generated/*\n!generated/keep.ts\n");
    writeFileSync(join(root, "generated", "drop.ts"), "export {};\n");
    writeFileSync(join(root, "generated", "keep.ts"), "export {};\n");
    const policy = createAutomaticLspPathPolicy(root, []);

    expect(findWorkspaceSymbolWarmTargets(root, ["package.json"], ["ts"], { policy })).toEqual([
      { projectRoot: root, file: join(root, "generated", "keep.ts") },
    ]);
  });
});

describe("workspaceSymbolCollectionResult", () => {
  const exclusion = {
    results: [],
    hasSupport: true,
    completedClientCount: 1,
    failures: [] as string[],
    excludedCount: 1,
    excludedExamples: ["dist/widget.d.ts"],
  };

  it("marks policy exclusions as the only gap", () => {
    expect(workspaceSymbolCollectionResult(exclusion)).toMatchObject({
      kind: "partial",
      metadata: { exclusionOnly: true },
    });
  });

  it.each([
    ["a route failure", { ...exclusion, failures: ["route failed"] }],
    ["a coverage gap", workspaceSymbolCoverageGap(exclusion, 1)],
  ])("does not mark exclusions as the only gap with %s", (_label, collection) => {
    const result = workspaceSymbolCollectionResult(collection);
    expect(result.kind).toBe("partial");
    expect(result.kind === "partial" && result.metadata?.exclusionOnly).toBeFalsy();
  });
});

describe("LspManager.workspaceSymbol filtering", () => {
  it("filters automatic results and discloses configured exclusions", async () => {
    const root = makeTempRoot();
    const excluded = join(root, "configured", "drop.ts");
    mkdirSync(dirname(excluded), { recursive: true });
    writeFileSync(excluded, "export const Drop = 1;\n");
    const visible = join(root, "src", "index.ts");
    const symbols = [
      {
        name: "Drop",
        kind: 12,
        location: { uri: fileToUri(excluded), range: { start: {}, end: {} } },
      },
      {
        name: "AnotherDrop",
        kind: 12,
        location: { uri: fileToUri(excluded), range: { start: {}, end: {} } },
      },
      {
        name: "Widget",
        kind: 12,
        location: { uri: fileToUri(visible), range: { start: {}, end: {} } },
      },
    ];
    const policy = createAutomaticLspPathPolicy(root, ["configured/"]);
    const manager = new LspManager(
      {
        servers: {
          typescript: {
            command: "node",
            args: [],
            fileTypes: ["ts"],
            rootMarkers: ["package.json"],
          },
        },
      },
      root,
      undefined,
      policy,
    );
    const client = {
      name: "typescript",
      root,
      status: "running",
      serverCapabilities: { workspaceSymbolProvider: true },
      workspaceSymbol: vi.fn().mockResolvedValue(completedCodeQuery(symbols)),
    };
    getClients(manager).set(`typescript:${root}`, client);

    const filtered = await manager.workspaceSymbol("Widget");

    expect(filtered).toMatchObject({
      kind: "partial",
      data: [symbols[2]],
      reason: "Automatic path policy excluded 2 workspace-symbol results.",
      metadata: {
        automaticPathExclusion: {
          excludedCount: 2,
          examples: ["configured/drop.ts"],
        },
        exclusionOnly: true,
      },
    });

    const explicit = await manager.workspaceSymbol("Drop", undefined, [excluded]);
    expect(explicit).toEqual({ kind: "completed", data: symbols });
  });
});

describe("LspManager.workspaceSymbol row limit", () => {
  it("reports a TypeScript result at the server row limit as partial", async () => {
    const root = makeTempRoot();
    const manager = new LspManager(
      {
        servers: {
          typescript: {
            command: "node",
            args: [],
            fileTypes: ["ts"],
            rootMarkers: ["package.json"],
          },
        },
      },
      root,
    );
    const row = {
      name: "Widget",
      kind: 13,
      location: { uri: fileToUri(join(root, "src", "index.ts")), range: { start: {}, end: {} } },
    };
    const client = {
      name: "typescript",
      root,
      status: "running",
      serverCapabilities: { workspaceSymbolProvider: true },
      workspaceSymbol: vi.fn().mockResolvedValue(completedCodeQuery(Array(256).fill(row))),
      documentSymbols: vi.fn().mockResolvedValue(completedCodeQuery([])),
      hover: vi.fn(),
      projectMembership: vi.fn().mockResolvedValue("configured"),
    };
    getClients(manager).set(`typescript:${root}`, client);
    vi.spyOn(manager, "ensureFileOpen").mockResolvedValue(client as never);

    const result = await manager.workspaceSymbol("Widget");
    expect(result).toMatchObject({
      kind: "partial",
      reason: expect.stringContaining("Use a more specific query or a scope."),
    });
    // A truncated list must block automatic target selection.
    expect(result).not.toHaveProperty("metadata.exclusionOnly");

    // The limit applies before scope filtering: do not advise a scope the caller already set.
    const scoped = await manager.workspaceSymbol("Widget", undefined, [join(root, "src")]);
    expect(scoped).toMatchObject({
      kind: "partial",
      reason: expect.stringContaining("pass an anchor target (file, line, character)"),
    });
    expect(scoped).not.toMatchObject({ reason: expect.stringContaining("or a scope") });
    expect(scoped).toMatchObject({ metadata: { rowLimit: { exactNamesComplete: false } } });

    // A scope equal to the session root narrows nothing; code_find passes it by default.
    expect(await manager.workspaceSymbol("Widget", undefined, [root])).toMatchObject({
      reason: expect.stringContaining("Use a more specific query or a scope."),
    });

    // The server sorts exact names first and cuts after: a cut answer whose
    // exact names lead and whose tail differs still holds every exact name.
    const partialRow = { ...row, name: "WidgetBox" };
    client.workspaceSymbol.mockResolvedValue(
      completedCodeQuery([row, ...Array(255).fill(partialRow)]),
    );
    expect(await manager.workspaceSymbol("widget", undefined, [join(root, "src")])).toMatchObject({
      kind: "partial",
      reason: expect.stringContaining("it includes every declaration named `widget`"),
      metadata: { rowLimit: { exactNamesComplete: true } },
    });
    // Another order proves nothing.
    client.workspaceSymbol.mockResolvedValue(
      completedCodeQuery([...Array(255).fill(partialRow), row]),
    );
    expect(await manager.workspaceSymbol("Widget")).toMatchObject({
      metadata: { rowLimit: { exactNamesComplete: false } },
    });

    // tsserver has no row limit, so the same row count is a complete answer.
    Object.assign(client, { typescriptSelection: { backend: "tsserver" } });
    expect(await manager.workspaceSymbol("Widget")).toMatchObject({ kind: "completed" });
  });
});

describe("LspManager.startWorkspaceSymbolWarmup", () => {
  /** A TypeScript route with three project roots; `releaseOpens` unblocks the gated opens. */
  function makeGatedWorkspace(onTransition?: (loadingProjects: boolean) => void) {
    const root = makeTempRoot();
    const declare = (name: string) => {
      const file = join(root, "packages", name, "src", "index.ts");
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(join(root, "packages", name, "package.json"), JSON.stringify({ name }));
      writeFileSync(file, "export const Widget = 1;\n");
      return {
        name: "Widget",
        kind: 13,
        location: { uri: fileToUri(file), range: { start: {}, end: {} } },
      };
    };
    const symbols = [declare("a"), declare("b")];
    const manager = new LspManager(
      {
        servers: {
          typescript: {
            command: "node",
            args: [],
            fileTypes: ["ts"],
            rootMarkers: ["package.json"],
          },
        },
      },
      root,
      (transition) => onTransition?.(transition.projectServers[0]?.loadingProjects === true),
    );
    // Like tsserver, the client answers only from projects with an open file.
    const opened = new Set<string>();
    const client = {
      name: "typescript",
      root,
      status: "running",
      ready: true,
      openFiles: [] as string[],
      serverCapabilities: { workspaceSymbolProvider: true },
      getReady: vi.fn().mockResolvedValue(undefined),
      getDiagnosticSnapshot: () => ({ entries: [], current: true, documents: [] }),
      notifyWorkspaceFileChanges: vi.fn(),
      shutdown: vi.fn().mockResolvedValue(undefined),
      dispose: vi.fn(),
      workspaceSymbol: vi.fn(async () =>
        completedCodeQuery(symbols.filter((symbol) => opened.has(symbol.location.uri))),
      ),
      documentSymbols: vi.fn().mockResolvedValue(completedCodeQuery([])),
      hover: vi.fn(),
      projectMembership: vi.fn().mockResolvedValue("configured"),
    };
    getClients(manager).set(`typescript:${root}`, client);
    let releaseOpens = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseOpens = resolve;
    });
    const ensureFileOpen = vi
      .spyOn(manager, "ensureFileOpen")
      .mockImplementation(async (filePath: string) => {
        await gate;
        opened.add(fileToUri(filePath));
        return client as never;
      });
    configureDebugRegistry({ enabled: true });
    const passes = () =>
      getDebugEvents({ source: "lsp", category: "workspace-symbol.warm-pass" }).events;
    return { manager, root, client, declare, symbols, ensureFileOpen, releaseOpens, passes };
  }

  it("publishes the route as loading projects for the duration of the pass", async () => {
    const published: boolean[] = [];
    const { manager, ensureFileOpen, releaseOpens } = makeGatedWorkspace((loading) =>
      published.push(loading),
    );
    const loading = () => manager.getKnownProjectServers([])[0]?.loadingProjects === true;

    const warmup = manager.startWorkspaceSymbolWarmup();
    await vi.waitFor(() => expect(ensureFileOpen).toHaveBeenCalledTimes(1));
    expect(loading()).toBe(true);
    releaseOpens();
    await warmup;

    expect(loading()).toBe(false);
    // Consumers such as the footer learn about both ends of the pass.
    expect(published[0]).toBe(true);
    expect(published.at(-1)).toBe(false);
  });

  it("reports a query partial when a project config changes during its own pass", async () => {
    const { manager, root, ensureFileOpen, releaseOpens } = makeGatedWorkspace();

    const query = manager.workspaceSymbol("Widget");
    await vi.waitFor(() => expect(ensureFileOpen).toHaveBeenCalledTimes(1));
    manager.noteWorkspaceChanges([
      { uri: fileToUri(join(root, "tsconfig.json")), type: FileChangeType.Changed },
    ]);
    releaseOpens();

    await expect(query).resolves.toMatchObject({
      kind: "partial",
      reason: expect.stringContaining("a project config changed"),
    });
  });

  it("stops a running pass on shutdown", async () => {
    const { manager, ensureFileOpen, releaseOpens, passes } = makeGatedWorkspace();

    const warmup = manager.startWorkspaceSymbolWarmup();
    await vi.waitFor(() => expect(ensureFileOpen).toHaveBeenCalledTimes(1));
    await manager.shutdownAll();
    releaseOpens();
    await warmup;

    expect(ensureFileOpen).toHaveBeenCalledTimes(1);
    expect(passes()).toHaveLength(0);
  });

  it("stops a running pass when its route restarts", async () => {
    const { manager, root, client, ensureFileOpen, releaseOpens, passes } = makeGatedWorkspace();
    // The pass must already be stopped while the restart waits for the old client.
    client.shutdown.mockImplementation(async () => {
      releaseOpens();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // The replacement fails to start, so only the old route's pass could open more files.
    vi.spyOn(
      manager as unknown as { createClient: (...args: never[]) => unknown },
      "createClient",
    ).mockReturnValue({
      start: vi.fn().mockRejectedValue(new Error("start failed")),
      forceKill: vi.fn().mockResolvedValue(undefined),
    });

    const warmup = manager.startWorkspaceSymbolWarmup();
    await vi.waitFor(() => expect(ensureFileOpen).toHaveBeenCalledTimes(1));
    await manager.restartClientsForFiles([join(root, "src", "index.ts")]);
    releaseOpens();
    await warmup;

    expect(ensureFileOpen).toHaveBeenCalledTimes(1);
    expect(passes()).toHaveLength(0);
  });
});
