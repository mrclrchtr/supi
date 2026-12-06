import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { completedCodeQuery, unavailableCodeQuery } from "@mrclrchtr/supi-code-runtime/api";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { fileToUri } from "@mrclrchtr/supi-core/path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectMembership } from "../../src/client/client-typescript-project.ts";
import type { DocumentSymbol } from "../../src/config/types.ts";
import { type BatchedRequestControl, RequestTimingBatch } from "../../src/debug-telemetry.ts";
import {
  ProjectWarmup,
  type ProjectWarmupHost,
  type WarmupClient,
} from "../../src/manager/project-warmup.ts";
import {
  type WorkspaceSymbolCollection,
  workspaceSymbolCollectionResult,
} from "../../src/manager/workspace-symbol-collection.ts";
import { createAutomaticLspPathPolicy } from "../../src/workspace-path-policy.ts";

const tempDirs: string[] = [];

afterEach(() => {
  resetDebugRegistry();
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Row = WorkspaceSymbolCollection["results"][number];

/** A workspace root with `src/index.ts`, plus one marker root per package. */
function makeWorkspaceRoot(packages: readonly string[]): { root: string; rows: Row[] } {
  const root = mkdtempSync(join(tmpdir(), "lsp-project-warmup-"));
  tempDirs.push(root);
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "test" }));
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "index.ts"), "export const Widget = 1;\n");
  const rows = packages.map((name) => declarePackage(root, name));
  return { root, rows };
}

function declarePackage(root: string, name: string): Row {
  const file = join(root, "packages", name, "src", "index.ts");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(join(root, "packages", name, "package.json"), JSON.stringify({ name }));
  writeFileSync(file, "export const Widget = 1;\n");
  return {
    name: "Widget",
    kind: 13,
    location: {
      uri: fileToUri(file),
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
    },
  };
}

/**
 * A TypeScript route that, like tsserver, answers `workspace/symbol` only from
 * projects with an open file. With `gated`, opens wait for `releaseOpens()`.
 */
function makeWorkspace(
  options: { packages?: readonly string[]; gated?: boolean; membership?: ProjectMembership } = {},
) {
  const { root, rows } = makeWorkspaceRoot(options.packages ?? ["a", "b"]);
  const opened = new Set<string>();
  const client = {
    name: "typescript",
    root,
    status: "running" as const,
    serverCapabilities: { workspaceSymbolProvider: true },
    getReady: vi.fn(async (_control?: BatchedRequestControl) => {}),
    // Stand in for the transport, which adds each completed request to the batch.
    documentSymbols: vi.fn(async (_file: string, control?: BatchedRequestControl) => {
      control?.requestTimings?.add("textDocument/documentSymbol", 4);
      return completedCodeQuery<DocumentSymbol[] | null>([]);
    }),
    hover: vi.fn(async () => completedCodeQuery(null)),
    projectMembership: vi.fn(
      async (): Promise<ProjectMembership> => options.membership ?? "configured",
    ),
  } satisfies WarmupClient;
  const routeKey = `typescript:${root}`;
  const clients = new Map<string, WarmupClient>([[routeKey, client]]);
  let releaseOpens = () => {};
  const gate = options.gated
    ? new Promise<void>((resolve) => {
        releaseOpens = resolve;
      })
    : Promise.resolve();
  const host = {
    clients: () => clients,
    serverConfig: (serverName: string) =>
      serverName === "typescript"
        ? { rootMarkers: ["package.json"], fileTypes: ["ts"] }
        : undefined,
    openFile: vi.fn(async (file: string, _control?: BatchedRequestControl) => {
      await gate;
      opened.add(fileToUri(file));
      return clients.get(routeKey) ?? null;
    }),
    beginTrackedFilesBatch: () => () => {},
    loadingChanged: vi.fn(),
  } satisfies ProjectWarmupHost;
  const warmup = new ProjectWarmup(host, {
    cwd: root,
    policy: createAutomaticLspPathPolicy(root, []),
  });
  /** The server's answer: rows of the loaded projects. */
  const serverRows = vi.fn(
    async (): Promise<Row[]> => rows.filter((row) => opened.has(row.location.uri)),
  );
  const query = async (scopes?: readonly string[]) =>
    workspaceSymbolCollectionResult(
      await warmup.collectComplete({
        collect: async () => ({
          results: await serverRows(),
          hasSupport: true,
          completedClientCount: 1,
          failures: [],
        }),
        routeMatches: () => true,
        scopes,
      }),
    );
  configureDebugRegistry({ enabled: true });
  return {
    root,
    rows,
    opened,
    client,
    clients,
    routeKey,
    host,
    warmup,
    serverRows,
    query,
    releaseOpens,
  };
}

const warmPasses = () =>
  getDebugEvents({ source: "lsp", category: "workspace-symbol.warm-pass" }).events;
const warmProbes = () =>
  getDebugEvents({ source: "lsp", category: "workspace-symbol.warm-probe" }).events;

describe("ProjectWarmup.collectComplete", () => {
  it("loads every project root before reporting a result complete", async () => {
    const { root, rows, opened, client, host, query } = makeWorkspace();
    // One project is already loaded, so the first request has an answering row.
    opened.add(rows[0]?.location.uri ?? "");

    // Concurrent first queries share one pass and both see every project. A
    // scope naming the workspace root selects the same roots as no scope.
    const results = await Promise.all([query(), query([root])]);
    for (const result of results) expect(result).toEqual({ kind: "completed", data: rows });
    // One persisted summary describes the shared pass; per-file probes stay debug-level.
    expect(warmPasses()).toHaveLength(1);
    expect(warmPasses()[0]).toMatchObject({
      level: "info",
      data: { server: "typescript", roots: 3, loadedRoots: 3, failedProbes: 0, limited: false },
    });
    // The pass reports its probe requests as totals, not one event per request.
    expect(warmPasses()[0]?.data).toMatchObject({
      requests: {
        "textDocument/documentSymbol": { count: client.documentSymbols.mock.calls.length },
      },
    });
    expect(warmProbes()).toEqual([]);
    const opens = host.openFile.mock.calls.length;

    await expect(query()).resolves.toEqual({ kind: "completed", data: rows });
    expect(host.openFile).toHaveBeenCalledTimes(opens);
  });

  it("probes with the pass's timing batch and hovers the first declaration", async () => {
    const { root, client, host, query } = makeWorkspace({ packages: [] });
    const file = join(root, "src", "index.ts");
    const selectionRange = { start: { line: 0, character: 13 }, end: { line: 0, character: 19 } };
    client.documentSymbols.mockResolvedValue(
      completedCodeQuery<DocumentSymbol[] | null>([
        { name: "Widget", kind: 13, range: selectionRange, selectionRange },
      ]),
    );

    await query();

    expect(host.openFile).toHaveBeenCalledWith(file, undefined);
    const batched = { requestTimings: expect.any(RequestTimingBatch) };
    expect(client.documentSymbols).toHaveBeenCalledWith(file, batched);
    expect(client.hover).toHaveBeenCalledWith(file, selectionRange.start, batched);
  });

  it("retries a probe that returned unavailable", async () => {
    const { client, query } = makeWorkspace({ packages: [], membership: "unknown" });
    client.documentSymbols.mockResolvedValueOnce(unavailableCodeQuery("not ready"));

    await query();
    await query();

    expect(client.documentSymbols).toHaveBeenCalledTimes(2);
  });

  it("skips inferred-project probes and reports partial when none reach a project", async () => {
    const { root, client, query } = makeWorkspace({ packages: [], membership: "inferred" });
    writeFileSync(join(root, "knip.config.ts"), "export default {};\n");

    await expect(query()).resolves.toMatchObject({
      kind: "partial",
      data: [],
      reason: expect.stringContaining("2 opened warm-up files loaded only inferred projects"),
    });
    // A probe that did not load its root keeps its own event, naming the file.
    expect(warmProbes().map((event) => event.data)).toEqual([
      expect.objectContaining({ outcome: "inferred", file: expect.any(String) }),
      expect.objectContaining({ outcome: "inferred", file: expect.any(String) }),
    ]);

    // Inferred probes are remembered: no reopening, and the gap stays visible.
    await expect(query()).resolves.toMatchObject({ kind: "partial" });
    expect(client.documentSymbols).toHaveBeenCalledTimes(2);
  });

  it("does not let an inferred-project hit end a later search as complete", async () => {
    const { root, serverRows, query } = makeWorkspace({ packages: [], membership: "inferred" });
    const toolRow: Row = {
      name: "ToolWidget",
      kind: 13,
      location: {
        uri: fileToUri(join(root, ".tool.ts")),
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      },
    };
    serverRows.mockResolvedValueOnce([]).mockResolvedValue([toolRow]);

    await expect(query()).resolves.toMatchObject({ kind: "partial" });
    // The inferred file's own symbol now matches, but the configured program
    // is still unsearched, so the result must stay partial.
    await expect(query()).resolves.toMatchObject({ kind: "partial", data: [toolRow] });
  });

  it("keeps a configured-project empty result complete", async () => {
    const { root, client, query } = makeWorkspace({ packages: [] });
    writeFileSync(join(root, "knip.config.ts"), "export default {};\n");

    await expect(query()).resolves.toEqual({ kind: "completed", data: [] });
    // The confirmed root stops further candidates.
    expect(client.documentSymbols).toHaveBeenCalledTimes(1);
    await expect(query()).resolves.toEqual({ kind: "completed", data: [] });
  });

  it("reports partial when a project config changes during its own pass, then completes", async () => {
    const { rows, host, warmup, query, releaseOpens } = makeWorkspace({ gated: true });

    const during = query();
    await vi.waitFor(() => expect(host.openFile).toHaveBeenCalledTimes(1));
    warmup.projectConfigChanged();
    releaseOpens();

    await expect(during).resolves.toMatchObject({
      kind: "partial",
      reason: expect.stringContaining("a project config changed"),
    });
    // The overtaken pass was not recorded: the next query runs its own and is complete.
    await expect(query()).resolves.toEqual({ kind: "completed", data: rows });
    expect(warmPasses()).toHaveLength(2);
  });
});

describe("ProjectWarmup.startBackground", () => {
  it("lets a query that arrives mid-pass join it instead of reopening the roots", async () => {
    const { rows, host, warmup, query, releaseOpens } = makeWorkspace({ gated: true });

    const background = warmup.startBackground();
    await vi.waitFor(() => expect(host.openFile).toHaveBeenCalledTimes(1));
    const during = query();
    releaseOpens();

    await expect(during).resolves.toEqual({ kind: "completed", data: rows });
    await background;
    expect(host.openFile).toHaveBeenCalledTimes(3);
    expect(warmPasses()).toHaveLength(1);

    await expect(query()).resolves.toEqual({ kind: "completed", data: rows });
    expect(host.openFile).toHaveBeenCalledTimes(3);
  });

  // Recorded: the query reuses the background pass. Unrecorded (a config
  // change overtook it): the query runs its own pass over already-warm files.
  it.each([
    ["recorded", false],
    ["unrecorded", true],
  ])(
    "collects again when the %s pass loaded projects while the query's first rows were in flight",
    async (_label, configChanges) => {
      const { rows, host, warmup, serverRows, query, releaseOpens } = makeWorkspace({
        gated: true,
      });
      let releaseRows = () => {};
      const rowsGate = new Promise<void>((resolve) => {
        releaseRows = resolve;
      });
      // The server answers the first request from the projects loaded when it arrived: none.
      serverRows.mockImplementationOnce(async () => {
        await rowsGate;
        return [];
      });

      const background = warmup.startBackground();
      await vi.waitFor(() => expect(host.openFile).toHaveBeenCalledTimes(1));
      const during = query();
      await vi.waitFor(() => expect(serverRows).toHaveBeenCalledTimes(1));
      if (configChanges) warmup.projectConfigChanged();
      releaseOpens();
      await background;
      releaseRows();

      await expect(during).resolves.toEqual({ kind: "completed", data: rows });
    },
  );

  it("loads a project root added by a config change during the pass", async () => {
    const { root, rows, host, warmup, query, releaseOpens } = makeWorkspace({ gated: true });

    const background = warmup.startBackground();
    await vi.waitFor(() => expect(host.openFile).toHaveBeenCalledTimes(1));
    // The pass already chose its roots; this one arrives too late for it.
    rows.push(declarePackage(root, "c"));
    warmup.projectConfigChanged();
    releaseOpens();
    await background;

    await expect(query()).resolves.toEqual({ kind: "completed", data: rows });
  });

  it("reports a route as loading only while its pass opens files", async () => {
    const { client, routeKey, host, warmup, releaseOpens } = makeWorkspace({ gated: true });
    let releaseReady = () => {};
    client.getReady.mockReturnValue(
      new Promise<void>((resolve) => {
        releaseReady = resolve;
      }),
    );

    const background = warmup.startBackground();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warmup.isLoading(routeKey)).toBe(false);
    releaseReady();
    await vi.waitFor(() => expect(host.openFile).toHaveBeenCalledTimes(1));
    expect(warmup.isLoading(routeKey)).toBe(true);
    releaseOpens();
    await background;

    expect(warmup.isLoading(routeKey)).toBe(false);
    // The owner learns about both ends of the pass.
    expect(host.loadingChanged.mock.calls).toEqual([[true], [false]]);
  });

  it.each([
    [
      "aborted",
      (warmup: ProjectWarmup, routeKey: string, _root: string) => warmup.abortBackground(routeKey),
    ],
    [
      "forgotten",
      (warmup: ProjectWarmup, _routeKey: string, root: string) =>
        warmup.forgetRoute("typescript", root),
    ],
  ])("stops a running pass when its route is %s", async (_label, stop) => {
    const { root, routeKey, host, warmup, releaseOpens } = makeWorkspace({ gated: true });

    const background = warmup.startBackground();
    await vi.waitFor(() => expect(host.openFile).toHaveBeenCalledTimes(1));
    stop(warmup, routeKey, root);
    releaseOpens();
    await background;

    expect(host.openFile).toHaveBeenCalledTimes(1);
    expect(warmPasses()).toHaveLength(0);
    expect(warmup.isLoading(routeKey)).toBe(false);
  });
});

describe("ProjectWarmup.warmProject", () => {
  it("keeps a replacement probe shared after the forgotten route's probe settles", async () => {
    const { root, clients, routeKey, warmup } = makeWorkspace({ packages: [] });
    const gatedClient = () => {
      let release = () => {};
      const result = new Promise<void>((resolve) => {
        release = resolve;
      });
      const client = {
        name: "typescript",
        root,
        status: "running" as const,
        serverCapabilities: { workspaceSymbolProvider: true },
        getReady: vi.fn(async () => {}),
        documentSymbols: vi.fn(async () => {
          await result;
          return completedCodeQuery<DocumentSymbol[] | null>([]);
        }),
        hover: vi.fn(async () => completedCodeQuery(null)),
        projectMembership: vi.fn(async (): Promise<ProjectMembership> => "configured"),
      } satisfies WarmupClient;
      return { client, release };
    };
    const first = gatedClient();
    const second = gatedClient();
    const file = join(root, "src", "index.ts");

    clients.set(routeKey, first.client);
    const firstWarm = warmup.warmProject(first.client, file);
    await vi.waitFor(() => expect(first.client.documentSymbols).toHaveBeenCalled());
    // The route restarts while the old probe is still in flight.
    warmup.forgetRoute("typescript", root);
    clients.set(routeKey, second.client);
    const secondWarm = warmup.warmProject(second.client, file);
    await vi.waitFor(() => expect(second.client.documentSymbols).toHaveBeenCalled());

    first.release();
    await firstWarm;
    // The old probe settling must not unregister the replacement's: a new caller joins it.
    const joined = warmup.warmProject(second.client, file);
    second.release();
    await Promise.all([secondWarm, joined]);
    expect(second.client.documentSymbols).toHaveBeenCalledTimes(1);

    // The replacement's project is now warm.
    await warmup.warmProject(second.client, file);
    expect(second.client.documentSymbols).toHaveBeenCalledTimes(1);
  });

  it("retries a primary-project probe that returned unavailable", async () => {
    const { client, warmup } = makeWorkspace({ packages: [] });
    client.documentSymbols.mockResolvedValueOnce(unavailableCodeQuery("not ready"));

    await warmup.warmPrimaryProject(client);
    await warmup.warmPrimaryProject(client);

    expect(client.documentSymbols).toHaveBeenCalledTimes(2);
  });
});
