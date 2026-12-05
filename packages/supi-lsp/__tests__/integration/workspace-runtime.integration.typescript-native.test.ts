import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { fixedSupiProjectTrust } from "@mrclrchtr/supi-core/config";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { afterEach, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { LspManager } from "../../src/manager/manager.ts";
import { createWorkspaceLspRuntimeOwner } from "../../src/session/runtime-registry.ts";
import { scanMissingServers, scanProjectCapabilities } from "../../src/session/scanner.ts";
import { waitFor, waitForConfirmedDiagnostics } from "../helpers/integration-utils.ts";

const require = createRequire(import.meta.url);
const native = path.dirname(require.resolve("@typescript/native/package.json"));
const legacy = path.dirname(require.resolve("typescript/package.json"));
let root: string | undefined;
let owner: ReturnType<typeof createWorkspaceLspRuntimeOwner> | undefined;

afterEach(async () => {
  await owner?.shutdown();
  owner = undefined;
  resetDebugRegistry();
  vi.unstubAllEnvs();
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = undefined;
});

// Installation layouts deliberately share only startup checks, not a duplicate
// semantic matrix. Public TypeScript/JavaScript acceptance owns that matrix.
it.each(["native-only", "mixed"])(
  "discovers and retries %s native installs without TLS, then re-resolves after a real process crash",
  async (layout) => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-ts7-launch-")));
    const selectedName = layout === "mixed" ? "@typescript/native" : "typescript";
    const link = path.join(root, "node_modules", selectedName);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    if (layout === "mixed")
      fs.symlinkSync(legacy, path.join(root, "node_modules/typescript"), "dir");
    const broken = path.join(root, "broken");
    fs.mkdirSync(broken);
    fs.writeFileSync(
      path.join(broken, "package.json"),
      JSON.stringify({ name: "typescript", version: "7.0.2", bin: { tsc: "fail.cjs" } }),
    );
    fs.writeFileSync(
      path.join(broken, "fail.cjs"),
      'process.stderr.write("selected native startup failed"); process.exit(1);',
    );
    fs.symlinkSync(broken, link, "dir");
    fs.writeFileSync(
      path.join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { strict: true, noEmit: true, target: "ES2022" },
        include: ["*.ts"],
      }),
    );
    const file = path.join(root, "index.ts");
    fs.writeFileSync(file, 'export const answer: number = "wrong";\n');
    vi.stubEnv("PATH", "");
    const typescript = loadConfig(root, {
      trust: fixedSupiProjectTrust(true),
      homeDir: path.join(root, "home"),
    }).servers.typescript;
    if (!typescript) throw new Error("Missing TypeScript route");
    const config = { servers: { typescript } };
    expect(scanProjectCapabilities(config, root)).toMatchObject([
      {
        root,
        typescript: { backend: "native", packageName: selectedName, compilerVersion: "7.0.2" },
      },
    ]);
    expect(scanMissingServers(config, root)).toEqual([]);
    const manager = new LspManager(config, root);
    owner = createWorkspaceLspRuntimeOwner(manager);
    const runtime = owner.runtime;

    // A selected process failure is final for this attempt, never a TLS fallback.
    await expect(runtime.waitUntilReadyForFile(file)).resolves.toMatchObject({
      kind: "unavailable",
    });
    expect(runtime.getProjectServers()).toMatchObject([
      {
        status: "error",
        typescript: { backend: "native" },
        failureMessage: expect.stringContaining("selected native startup failed"),
      },
    ]);
    fs.unlinkSync(link);
    fs.symlinkSync(native, link, "dir");
    await expect(
      runtime.waitUntilReadyForFile(file, { retryFailedRoute: true, timeoutMs: 20_000 }),
    ).resolves.toMatchObject({ kind: "ready" });
    expect(JSON.stringify(await runtime.hover(file, { line: 0, character: 14 }))).toContain(
      "answer: number",
    );
    const errors = await waitForConfirmedDiagnostics(
      runtime,
      file,
      "first diagnostics from the native backend",
    );
    expect(errors).toMatchObject({
      kind: "completed",
      data: expect.arrayContaining([
        expect.objectContaining({
          severity: 1,
          message: expect.stringContaining("not assignable"),
        }),
      ]),
    });
    fs.writeFileSync(file, "export const answer: number = 42;\n");
    await expect(runtime.fileDiagnostics(file)).resolves.toMatchObject({
      kind: "completed",
      data: [],
    });

    // Repair to a different launcher path while retaining the healthy process.
    const repaired = path.join(root, "repaired");
    fs.mkdirSync(repaired);
    fs.writeFileSync(
      path.join(repaired, "package.json"),
      JSON.stringify({ name: "typescript", version: "7.0.2", bin: { tsc: "new-launcher.mjs" } }),
    );
    const startupMarker = path.join(repaired, "started");
    fs.writeFileSync(
      path.join(repaired, "new-launcher.mjs"),
      `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(startupMarker)}, "started");\nawait import(${JSON.stringify(pathToFileURL(path.join(native, "bin/tsc")).href)});`,
    );
    fs.unlinkSync(link);
    fs.symlinkSync(repaired, link, "dir");
    const original = await manager.getClientForFile(file);
    const pid = (original as unknown as { process: { pid?: number } }).process?.pid;
    if (!pid) throw new Error("Expected a live native process");
    await runtime.hover(file, { line: 0, character: 14 });
    expect(await manager.getClientForFile(file)).toBe(original);
    expect(fs.existsSync(startupMarker)).toBe(false);
    process.kill(pid, "SIGKILL");
    await waitFor(
      async () => runtime.getProjectServers()[0]?.statusReason,
      (reason) => reason === "process-crashed",
      { label: "native process crash" },
    );
    const recovered = await runtime.recoverDiagnostics({
      restartIfStillStale: false,
      processCrashDemand: { scopes: [file] },
    });
    expect(recovered.processCrashRecovery).toMatchObject({ recoveredRoutes: 1 });
    expect(fs.readFileSync(startupMarker, "utf8")).toBe("started");
    // The replacement process can send `workspace/diagnostic/refresh` shortly
    // after it starts. That refresh invalidates diagnostic evidence, so one
    // query that overlaps it is `partial` by design (ADR 0022). Wait for the
    // eventual confirmation; the last value names the reason on failure.
    await expect(
      waitForConfirmedDiagnostics(runtime, file, "confirmed diagnostics after crash recovery"),
    ).resolves.toMatchObject({ kind: "completed", data: [] });
    expect(runtime.getProjectServers()).toMatchObject([
      {
        status: "running",
        typescript: { backend: "native", packageName: selectedName, compilerVersion: "7.0.2" },
      },
    ]);
    if (layout === "native-only") {
      const dependency = path.join(root, "value.ts");
      fs.writeFileSync(dependency, "export const value: number = 1;\n");
      fs.writeFileSync(
        file,
        'import { value } from "./value";\nexport const answer: number = value;\n',
      );
      // tsgo schedules its own `workspace/diagnostic/refresh` after workspace
      // file changes; a query that overlaps it is released by design (ADR 0022).
      // Wait for the eventual confirmation; a completed result is still fresh.
      await expect(
        waitForConfirmedDiagnostics(runtime, file, "diagnostics with a new dependency"),
      ).resolves.toMatchObject({ kind: "completed", data: [] });
      await runtime.fileDiagnostics(dependency);
      fs.writeFileSync(dependency, 'export const value: string = "changed";\n');
      const invalidated = await waitForConfirmedDiagnostics(
        runtime,
        file,
        "diagnostics after a dependency change",
      );
      expect(invalidated).toMatchObject({
        kind: "completed",
        data: expect.arrayContaining([
          expect.objectContaining({
            severity: 1,
            message: expect.stringContaining("not assignable"),
          }),
        ]),
      });
      fs.writeFileSync(dependency, "export const value: number = 1;\n");
      expect(await runtime.refreshOpenDiagnostics()).toMatchObject({
        requested: 2,
        confirmed: 2,
        unconfirmed: 0,
        failed: 0,
      });
      await expect(
        waitForConfirmedDiagnostics(runtime, file, "diagnostics after a dependency repair"),
      ).resolves.toMatchObject({ kind: "completed", data: [] });
    }
    await owner.shutdown();
    expect(runtime.getProjectServers()).toEqual([]);
  },
  60_000,
);

it("reports known native selection facts when launch-file validation fails without TLS", async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-ts7-broken-")));
  fs.mkdirSync(path.join(root, "node_modules/typescript"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "node_modules/typescript/package.json"),
    JSON.stringify({ name: "typescript", version: "7.0.2", bin: { tsc: "missing.cjs" } }),
  );
  fs.writeFileSync(path.join(root, "tsconfig.json"), "{}");
  const file = path.join(root, "index.ts");
  fs.writeFileSync(file, "export const value = 1;");
  const typescript = loadConfig(root, {
    trust: fixedSupiProjectTrust(true),
    homeDir: path.join(root, "home"),
  }).servers.typescript;
  if (!typescript) throw new Error("Missing TypeScript route");
  vi.stubEnv("PATH", "");
  const config = { servers: { typescript } };
  const detected = scanProjectCapabilities(config, root);
  expect(detected).toMatchObject([
    {
      typescript: { backend: "native", packageName: "typescript", compilerVersion: "7.0.2" },
      failureMessage: expect.stringContaining("missing.cjs"),
    },
  ]);
  expect(scanMissingServers(config, root)).toMatchObject([
    { failureMessage: detected[0]?.failureMessage },
  ]);
  owner = createWorkspaceLspRuntimeOwner(new LspManager(config, root));
  await expect(owner.runtime.waitUntilReadyForFile(file)).resolves.toMatchObject({
    kind: "unavailable",
  });
  expect(owner.runtime.getProjectServers()).toMatchObject([
    {
      status: "error",
      typescript: { backend: "native", packageName: "typescript", compilerVersion: "7.0.2" },
      failureMessage: expect.stringContaining("Repair/install the selected TypeScript package"),
    },
  ]);
});

it("routes and synchronizes native TSX/JSX and module suffixes", async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-ts7-variants-")));
  fs.mkdirSync(path.join(root, "node_modules"));
  fs.symlinkSync(native, path.join(root, "node_modules/typescript"), "dir");
  fs.writeFileSync(
    path.join(root, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: { allowJs: true, checkJs: true, jsx: "preserve", noEmit: true },
      include: ["**/*"],
    }),
  );
  const typescript = loadConfig(root, {
    trust: fixedSupiProjectTrust(true),
    homeDir: path.join(root, "home"),
  }).servers.typescript;
  if (!typescript) throw new Error("Missing TypeScript route");
  owner = createWorkspaceLspRuntimeOwner(new LspManager({ servers: { typescript } }, root));
  const runtime = owner.runtime;
  for (const extension of ["tsx", "jsx", "mts", "cts", "mjs", "cjs"]) {
    const file = path.join(root, `source.${extension}`);
    const jsx = extension.endsWith("sx") ? "\nexport const view = <div />;\n" : "\n";
    fs.writeFileSync(file, `export let value = 1;${jsx}`);
    expect(await runtime.waitUntilReadyForFile(file)).toMatchObject({ kind: "ready" });
    expect(JSON.stringify(await runtime.hover(file, { line: 0, character: 12 }))).toContain(
      "value: number",
    );
    fs.writeFileSync(file, `export let value = "edited";${jsx}`);
    expect(JSON.stringify(await runtime.hover(file, { line: 0, character: 12 }))).toContain(
      "value: string",
    );
  }
  expect(runtime.getProjectServers()).toMatchObject([{ typescript: { backend: "native" } }]);
}, 30_000);

// Exact-name selection from a cut answer relies on the native server's order:
// it sorts exact names first and cuts at 256 rows afterwards.
it("keeps every exact-name declaration in a native answer cut at its row limit", async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-ts7-row-limit-")));
  fs.mkdirSync(path.join(root, "node_modules"));
  fs.symlinkSync(native, path.join(root, "node_modules/typescript"), "dir");
  fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ include: ["*.ts"] }));
  const partial = Array.from({ length: 300 }, (_, i) => `export function gitAa${i}() {}`);
  // Exact names in the last file and after the partial names, so the server's order decides.
  fs.writeFileSync(path.join(root, "a.ts"), `${partial.join("\n")}\n`);
  fs.writeFileSync(
    path.join(root, "z.ts"),
    "export function git() {}\nexport type T = { git: 1 };\n",
  );
  vi.stubEnv("PATH", "");
  const typescript = loadConfig(root, {
    trust: fixedSupiProjectTrust(true),
    homeDir: path.join(root, "home"),
  }).servers.typescript;
  if (!typescript) throw new Error("Missing TypeScript route");
  owner = createWorkspaceLspRuntimeOwner(new LspManager({ servers: { typescript } }, root));
  await expect(owner.runtime.waitUntilReadyForFile(path.join(root, "a.ts"))).resolves.toMatchObject(
    { kind: "ready" },
  );

  const result = await owner.runtime.workspaceSymbol("git");
  expect(result).toMatchObject({
    kind: "partial",
    metadata: { rowLimit: { exactNamesComplete: true } },
  });
  const rows = result.kind === "partial" ? result.data : [];
  expect(rows).toHaveLength(256);
  expect(rows.slice(0, 2).map((row) => row.name)).toEqual(["git", "git"]);
}, 30_000);

// The native server reports no project membership and drops a project that
// excludes its only open file once other projects load. A fixture script the
// test project excludes sorts before its test files as a warm-up candidate.
it("loads a project whose first warm-up candidate it excludes", async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-ts7-warm-excluded-")));
  const dir = root;
  const write = (file: string, content: unknown): string => {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
    return target;
  };
  fs.mkdirSync(path.join(root, "node_modules"));
  fs.symlinkSync(native, path.join(root, "node_modules/typescript"), "dir");
  write("tsconfig.json", { include: ["src/**/*.ts"] });
  write("__tests__/tsconfig.json", { include: ["**/*.ts", "../src/**/*.ts"] });
  const source = write("src/value.ts", "export const value = 1;\n");
  write("__tests__/fixtures/server.mjs", "export const fixture = 1;\n");
  write(
    "__tests__/unit/value.test.ts",
    'import { value } from "../../src/value";\nexport const checked = value;\n',
  );
  // Projects opened after the excluded candidate make the server drop its project.
  for (const name of ["a", "b", "c", "d", "e", "f"]) {
    write(`packages/${name}/tsconfig.json`, { include: ["src/**/*.ts"] });
    write(`packages/${name}/src/index.ts`, `export const ${name} = 1;\n`);
  }
  vi.stubEnv("PATH", "");
  const typescript = loadConfig(root, {
    trust: fixedSupiProjectTrust(true),
    homeDir: path.join(root, "home"),
  }).servers.typescript;
  if (!typescript) throw new Error("Missing TypeScript route");
  owner = createWorkspaceLspRuntimeOwner(new LspManager({ servers: { typescript } }, root));
  await expect(owner.runtime.waitUntilReadyForFile(source)).resolves.toMatchObject({
    kind: "ready",
  });

  configureDebugRegistry({ enabled: true });
  const symbols = await owner.runtime.workspaceSymbol("checked");
  expect(symbols).toMatchObject({ kind: "completed", data: [{ name: "checked" }] });
  // The skipped candidate is named with its cause, not as an inferred project.
  const probes = getDebugEvents({ source: "lsp", category: "workspace-symbol.warm-probe" });
  expect(probes.events.map((event) => event.data)).toEqual([
    { server: "typescript", file: "__tests__/fixtures/server.mjs", outcome: "excluded" },
  ]);

  const references = await owner.runtime.references(source, { line: 0, character: 13 });
  expect(references.kind).toBe("completed");
  const uris = references.kind === "completed" ? references.data.map((row) => row.uri) : [];
  expect(uris.some((uri) => uri.endsWith("/__tests__/unit/value.test.ts"))).toBe(true);
}, 30_000);
