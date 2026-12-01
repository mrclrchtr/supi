/**
 * Tests for the code_health tool (Phase 1.5).
 *
 * Covers diagnostic summary, server status, and the health renderer.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { WorkspaceLspRuntime } from "@mrclrchtr/supi-lsp/api";
import { createPiMock, getTool, makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import codeIntelligenceExtension from "../../../../src/extension.ts";
import { clearMockRuntime, registerMockProvider } from "../../../helpers/register-mock-runtime.ts";
import { createWorkspaceLspRuntimeFake } from "../../../helpers/workspace-runtime-fake.ts";

const mockLspFns = vi.hoisted(() => ({
  getWorkspaceLspRuntime: vi.fn<(cwd: string) => unknown>(),
}));

vi.mock("@mrclrchtr/supi-lsp/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mrclrchtr/supi-lsp/api")>();
  return {
    ...actual,
    getWorkspaceLspRuntime: mockLspFns.getWorkspaceLspRuntime,
    isLikelyStaleDiagnostic: vi.fn(() => false),
  };
});

let tmpDir: string;

function emptyEvidence() {
  return {
    requested: 0,
    confirmed: 0,
    unconfirmed: 0,
    failed: 0,
    removed: 0,
    documents: [],
  } as const;
}

beforeEach(() => {
  tmpDir = mkdtempSync(path.join(os.tmpdir(), "code-health-"));
  // Default: LSP unavailable for existing tests
  mockLspFns.getWorkspaceLspRuntime.mockReturnValue({
    kind: "unavailable",
    reason: "no active session",
  });
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  clearMockRuntime();
  vi.clearAllMocks();
});

function mockReadyLsp(
  overrides: Partial<{
    getOutstandingDiagnostics: ReturnType<typeof vi.fn>;
    getProjectServers: ReturnType<typeof vi.fn>;
    waitUntilReadyForFile: ReturnType<typeof vi.fn>;
    getWorkspaceDiagnosticSummary: ReturnType<typeof vi.fn>;
    peekRemovedTrackedFiles: () => readonly string[];
    acknowledgeRemovedTrackedFiles: (files: readonly string[]) => void;
    fileDiagnostics: ReturnType<typeof vi.fn>;
    recoverDiagnostics: ReturnType<typeof vi.fn>;
    pruneMissingFiles: ReturnType<typeof vi.fn>;
    refreshOpenDiagnostics: ReturnType<typeof vi.fn>;
    noteWorkspaceChanges: ReturnType<typeof vi.fn>;
    syncWorkspaceSentinelSnapshot: ReturnType<typeof vi.fn>;
    scanWorkspaceSources: ReturnType<typeof vi.fn>;
    bulkTrackFiles: ReturnType<typeof vi.fn>;
    isSupportedSourceFile: ReturnType<typeof vi.fn>;
    closeFile: ReturnType<typeof vi.fn>;
    trackFile: ReturnType<typeof vi.fn>;
  }> = {},
) {
  const runtime = {
    peekRemovedTrackedFiles: () => [],
    acknowledgeRemovedTrackedFiles: () => {},
    getOutstandingDiagnostics: vi.fn().mockReturnValue({
      entries: [],
      current: true,
      evidence: emptyEvidence(),
    }),
    waitUntilReadyForFile: vi.fn().mockResolvedValue({ kind: "ready" }),
    getProjectServers: vi.fn().mockReturnValue([
      {
        name: "typescript",
        root: tmpDir,
        fileTypes: ["ts"],
        status: "running",
        ready: true,
      },
    ]),
    getWorkspaceDiagnosticSummary: vi.fn().mockReturnValue({
      entries: [],
      current: true,
      evidence: emptyEvidence(),
    }),
    fileDiagnostics: vi.fn().mockResolvedValue(null),
    recoverDiagnostics: vi.fn().mockResolvedValue({
      attemptedClients: 0,
      restartedClients: 0,
      diagnosticEvidence: emptyEvidence(),
      staleAssessment: { suspected: false, matchedFiles: [], warning: null },
    }),
    pruneMissingFiles: vi.fn().mockReturnValue([]),
    refreshOpenDiagnostics: vi.fn().mockResolvedValue(emptyEvidence()),
    noteWorkspaceChanges: vi.fn(),
    syncWorkspaceSentinelSnapshot: vi.fn((previous: Map<string, number>) => ({
      snapshot: previous,
      changes: [],
    })),
    scanWorkspaceSources: vi.fn().mockResolvedValue({
      status: "complete",
      reason: null,
      observedFileCount: 0,
      files: [],
    }),
    bulkTrackFiles: vi.fn().mockResolvedValue({ outcomes: [] }),
    isSupportedSourceFile: vi.fn().mockReturnValue(true),
    closeFile: vi.fn(),
    trackFile: vi.fn().mockResolvedValue(true),
    ...overrides,
  };

  mockLspFns.getWorkspaceLspRuntime.mockReturnValue({
    kind: "ready",
    runtime: createWorkspaceLspRuntimeFake(runtime as Partial<WorkspaceLspRuntime>),
  });

  return runtime;
}

describe("code_health tool", () => {
  it("is registered as an active public tool", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    expect(tool).toBeDefined();
    expect(tool.name).toBe("code_health");
    expect(typeof tool.execute).toBe("function");
    expect(tool.parameters).toBeDefined();
  });

  it("has parameters matching the planned V2 schema", () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health") as {
      parameters?: { properties?: Record<string, unknown> };
    };

    const props = tool.parameters?.properties;
    expect(props).toBeDefined();
    expect(props).toHaveProperty("scope");
    expect(props).toHaveProperty("refresh");
    expect(props).toHaveProperty("include");
    expect(props).toHaveProperty("level");
  });

  it("returns workspace diagnostic summary when called with no args", async () => {
    registerMockProvider(tmpDir);

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-1",
      {},
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
    };

    // Should return a health report, not an error
    expect(result.content[0].text).not.toContain("**Error");
    expect(result.content[0].text).toContain("Health");
  });

  it("returns error-like output when LSP is not available", async () => {
    // No registerMockProvider call — LSP is unavailable
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-2",
      {},
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
    };

    // Should report that LSP is not available, not throw
    expect(result.content[0].text).toContain("LSP");
  });

  it("includes diagnostics section when include contains diagnostics", async () => {
    registerMockProvider(tmpDir);

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-3",
      { include: ["diagnostics"] },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
    };

    expect(result.content[0].text).toContain("Diagnostics");
  });

  it("includes servers section when include contains servers", async () => {
    registerMockProvider(tmpDir);

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-4",
      { include: ["servers"] },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
    };

    // Servers section may be empty when no real LSP is running,
    // but the tool should not error
    expect(result.content[0].text).not.toContain("**Error");
  });

  it("defaults to diagnostics + servers when include is omitted", async () => {
    registerMockProvider(tmpDir);
    mockReadyLsp();

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-6",
      {},
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
    };

    expect(result.content[0].text).toContain("### Diagnostics");
    expect(result.content[0].text).toContain("### Servers");
  });

  it("does not infer semantic availability from a ready runtime with zero servers", async () => {
    registerMockProvider(tmpDir);
    mockReadyLsp({ getProjectServers: vi.fn().mockReturnValue([]) });

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");
    const result = (await tool.execute(
      "test-ready-zero-servers",
      { include: ["diagnostics", "servers"] },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
      details?: {
        type: "health";
        data: {
          semanticState: { kind: string; reason?: string } | null;
          sections: Array<{ key: string; status: string; provenance: unknown[] }>;
          provenance: Array<{ source: string }>;
        };
      };
    };

    expect(result.details?.data.semanticState).toEqual({
      kind: "pending",
      reason: "No active, ready project servers",
    });
    expect(result.details?.data.sections).toEqual([
      expect.objectContaining({ key: "diagnostics", status: "unavailable", provenance: [] }),
      expect.objectContaining({ key: "servers", status: "complete" }),
    ]);
    expect(result.details?.data.provenance).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ source: "semantic" })]),
    );
    expect(result.content[0].text).toContain("No active, ready project servers");
    expect(result.content[0].text).toContain("Diagnostics unavailable");
  });

  it("marks a running route that still loads its projects", async () => {
    registerMockProvider(tmpDir);
    mockReadyLsp({
      getProjectServers: vi.fn(() => [
        {
          name: "typescript",
          root: tmpDir,
          fileTypes: ["ts"],
          status: "running",
          openFiles: [],
          ready: true,
          loadingProjects: true,
        },
      ]),
    });

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const result = (await getTool(pi, "code_health").execute(
      "loading-projects",
      { include: ["servers"] },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ text: string }>;
      structuredContent: { servers: Array<{ loadingProjects?: boolean }> };
    };

    expect(result.content[0]?.text).toContain(
      "(ts) — running, loading projects (symbol queries wait)",
    );
    expect(result.structuredContent.servers[0]?.loadingProjects).toBe(true);
  });

  it("keeps file-scoped server-only health passive", async () => {
    registerMockProvider(tmpDir);
    const file = path.join(tmpDir, "src", "index.ts");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "const value = 1;\n", "utf-8");
    const waitUntilReadyForFile = vi.fn().mockResolvedValue({ kind: "ready" });
    mockReadyLsp({
      waitUntilReadyForFile,
      getProjectServers: vi.fn(() => [
        {
          name: "typescript",
          root: tmpDir,
          fileTypes: ["ts"],
          status: "error",
          ready: false,
          statusReason: "process-crashed",
        },
      ]),
    });

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const result = (await getTool(pi, "code_health").execute(
      "passive-file-server-status",
      { scope: "src/index.ts", include: ["servers"], refresh: false },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as { content: Array<{ text: string }> };

    expect(waitUntilReadyForFile).not.toHaveBeenCalled();
    expect(result.content[0]?.text).toContain("workspace routes: 1 error");
    expect(result.content[0]?.text).toContain("next evidence operation will recover");
  });

  it("reports file readiness timeout in semantic and diagnostic reasons", async () => {
    registerMockProvider(tmpDir);
    const file = path.join(tmpDir, "src", "index.ts");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "const value = 1;\n", "utf-8");
    const reason = "Semantic provider did not become ready within the wait window; retry shortly.";
    mockReadyLsp({
      waitUntilReadyForFile: vi.fn().mockResolvedValue({ kind: "timeout" }),
    });

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const result = (await getTool(pi, "code_health").execute(
      "file-readiness-timeout",
      { scope: "src/index.ts", include: ["diagnostics", "servers"] },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ text: string }>;
      details?: {
        type: "health";
        data: {
          semanticState: { kind: string; reason?: string } | null;
          diagnosticObservation: { kind: string; reason?: string };
        };
      };
    };

    expect(result.details?.data.semanticState).toEqual({ kind: "pending", reason });
    expect(result.details?.data.diagnosticObservation).toEqual(
      expect.objectContaining({ kind: "unavailable", reason }),
    );
    expect(result.content[0]?.text).toContain("Diagnostics pending — LSP may still be warming");
    expect(result.content[0]?.text).toContain(reason);
  });

  it("recovers a non-ready server before deciding diagnostic availability", async () => {
    registerMockProvider(tmpDir);
    let ready = false;
    const recoverDiagnostics = vi.fn(async () => {
      ready = true;
      return {
        attemptedClients: 1,
        restartedClients: 1,
        diagnosticEvidence: emptyEvidence(),
        staleAssessment: { suspected: false, matchedFiles: [], warning: null },
      };
    });
    mockReadyLsp({
      getProjectServers: vi.fn(() => [
        {
          name: "typescript",
          root: tmpDir,
          fileTypes: ["ts"],
          status: "running",
          ready,
        },
      ]),
      recoverDiagnostics,
      getWorkspaceDiagnosticSummary: vi.fn(() => ({
        current: true,
        entries: [{ file: "src/index.ts", errors: 1, warnings: 0 }],
        evidence: {
          requested: 1,
          confirmed: 1,
          unconfirmed: 0,
          failed: 0,
          removed: 0,
          documents: [{ file: "src/index.ts", status: "confirmed" as const }],
        },
      })),
    });

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const result = (await getTool(pi, "code_health").execute(
      "test-recover-before-availability",
      { include: ["diagnostics"], refresh: true },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ text: string }>;
      details?: {
        type: "health";
        data: { semanticState: { kind: string } | null; diagnosticFileCount: number };
      };
    };

    expect(recoverDiagnostics).toHaveBeenCalledOnce();
    expect(result.details?.data.semanticState).toEqual({ kind: "ready" });
    expect(result.details?.data.diagnosticFileCount).toBe(1);
    expect(result.content[0].text).toContain("1 file with issues");
  });

  it("shows diagnostics from the final refresh report in the same code_health call", async () => {
    registerMockProvider(tmpDir);
    const evidence = {
      requested: 2,
      confirmed: 2,
      unconfirmed: 0,
      failed: 0,
      removed: 0,
      documents: [
        { file: "src/existing.ts", status: "confirmed" as const },
        { file: "src/new.ts", status: "confirmed" as const },
      ],
    };
    const diagnostic = {
      message: "New file has a type error",
      severity: 1,
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
    };
    const runtime = mockReadyLsp({
      getWorkspaceDiagnosticSummary: vi.fn().mockReturnValue({
        entries: [{ file: "src/existing.ts", errors: 1, warnings: 0 }],
        current: true,
        evidence: {
          requested: 1,
          confirmed: 1,
          unconfirmed: 0,
          failed: 0,
          removed: 0,
          documents: [{ file: "src/existing.ts", status: "confirmed" as const }],
        },
      }),
      getOutstandingDiagnostics: vi.fn().mockReturnValue({
        entries: [{ file: "src/existing.ts", diagnostics: [diagnostic] }],
        current: true,
        evidence,
      }),
      refreshOpenDiagnostics: vi.fn().mockResolvedValue(evidence),
      recoverDiagnostics: vi.fn().mockResolvedValue({
        attemptedClients: 1,
        restartedClients: 0,
        diagnosticEvidence: evidence,
        diagnosticReport: {
          summary: {
            entries: [
              { file: "src/existing.ts", errors: 1, warnings: 0 },
              { file: "src/new.ts", errors: 1, warnings: 0 },
            ],
            current: true,
            evidence,
          },
          outstanding: {
            entries: [
              { file: "src/existing.ts", diagnostics: [diagnostic] },
              { file: "src/new.ts", diagnostics: [diagnostic] },
            ],
            current: true,
            evidence,
          },
        },
        staleAssessment: { suspected: false, matchedFiles: [], warning: null },
      }),
    });

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const result = (await getTool(pi, "code_health").execute(
      "test-final-diagnostic-report",
      { include: ["diagnostics"], refresh: true, level: "detailed" },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as { content: Array<{ text: string }> };

    expect(result.content[0].text).toContain("src/new.ts");
    expect(result.content[0].text).toContain("2 requested, 2 confirmed");
    expect(runtime.getWorkspaceDiagnosticSummary).not.toHaveBeenCalled();
  });

  it("reports a retained tracked-file removal until a refresh delivers it once", async () => {
    // Regression for #606: a passive read or background server refresh had
    // already cleared the deleted file, so the refresh reported clean.
    registerMockProvider(tmpDir);
    mkdirSync(path.join(tmpDir, "src"));
    const removed = new Set([path.join(tmpDir, "src", "gone.ts")]);
    const evidence = {
      requested: 1,
      confirmed: 1,
      unconfirmed: 0,
      failed: 0,
      removed: 0,
      documents: [{ file: "src/keep.ts", status: "confirmed" as const }],
    };
    const report = {
      summary: { entries: [], current: true, evidence },
      outstanding: { entries: [], current: true, evidence },
    };
    const runtime = mockReadyLsp({
      getWorkspaceDiagnosticSummary: vi.fn().mockReturnValue(report.summary),
      refreshOpenDiagnostics: vi.fn().mockResolvedValue(evidence),
      recoverDiagnostics: vi.fn().mockResolvedValue({
        attemptedClients: 1,
        restartedClients: 0,
        diagnosticEvidence: evidence,
        diagnosticReport: report,
        staleAssessment: { suspected: false, matchedFiles: [], warning: null },
      }),
      peekRemovedTrackedFiles: () => [...removed],
      acknowledgeRemovedTrackedFiles: (files) => {
        for (const file of files) removed.delete(file);
      },
    });
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const run = async (refresh: boolean) =>
      (
        (await getTool(pi, "code_health").execute(
          "test-retained-removal",
          { include: ["diagnostics"], scope: "src", refresh },
          undefined,
          undefined,
          makeCtx({ cwd: tmpDir }),
        )) as { content: Array<{ text: string }> }
      ).content[0].text;

    // A passive call shows the removal but does not consume it.
    expect(await run(false)).toContain("Removed since last tracked: `src/gone.ts`");
    const refreshed = await run(true);
    expect(refreshed).toContain("2 requested, 1 confirmed, 0 unconfirmed, 0 failed, 1 removed");
    expect(refreshed).toContain("Removed since last tracked: `src/gone.ts`");
    expect(runtime.recoverDiagnostics).toHaveBeenCalled();

    const next = await run(true);
    expect(next).not.toContain("Removed since last tracked");
    expect(next).toContain("No errors or warnings in 1 confirmed tracked file");
  });

  it("preserves an explicitly empty include list instead of applying defaults", async () => {
    registerMockProvider(tmpDir);
    mockReadyLsp();

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-empty-include",
      { include: [] },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
      details?: { type: "health"; data: { includedSections: string[]; sections: unknown[] } };
    };

    expect(result.content[0].text).not.toContain("### Diagnostics");
    expect(result.content[0].text).not.toContain("### Servers");
    expect(result.details?.data.includedSections).toEqual([]);
    expect(result.details?.data.sections).toEqual([]);
  });

  it("ignores workspace diagnostic summary entries with zero errors and warnings", async () => {
    registerMockProvider(tmpDir);
    mockReadyLsp({
      getWorkspaceDiagnosticSummary: vi.fn().mockReturnValue({
        current: true,
        entries: [{ file: "src/clean.ts", errors: 0, warnings: 0 }],
        evidence: {
          requested: 1,
          confirmed: 1,
          unconfirmed: 0,
          failed: 0,
          removed: 0,
          documents: [{ file: "src/clean.ts", status: "confirmed" as const }],
        },
      }),
    });

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-6-zero-counts",
      { include: ["diagnostics"] },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
    };

    expect(result.content[0].text).toContain("No errors or warnings in 1 confirmed tracked file.");
    expect(result.content[0].text).not.toContain("1 file with issues: 0 errors, 0 warnings");
    expect(result.content[0].text).not.toContain("src/clean.ts");
  });

  it("renders only the requested sections when include is provided", async () => {
    registerMockProvider(tmpDir);
    mockReadyLsp();

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-6b",
      { include: ["servers"] },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
    };

    expect(result.content[0].text).toContain("### Servers");
    expect(result.content[0].text).not.toContain("### Diagnostics");
  });

  it.each([
    ["coverage section", { include: ["coverage"] }],
    ["unused section", { include: ["unused"] }],
    ["coveragePath", { coveragePath: "coverage.json" }],
    ["unusedPath", { unusedPath: "unused.json" }],
  ])("rejects the removed %s input", async (_label, input) => {
    registerMockProvider(tmpDir);
    mockReadyLsp();

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const result = (await getTool(pi, "code_health").execute(
      "removed-health-input",
      input,
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as { content: Array<{ type: string; text: string }> };

    expect(result.content[0].text).toContain("**Error:**");
  });

  it("accepts level: summary", async () => {
    registerMockProvider(tmpDir);

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-7",
      { level: "summary" },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
    };

    expect(result.content[0].text).not.toContain("**Error");
  });

  it("accepts level: detailed", async () => {
    registerMockProvider(tmpDir);

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-8",
      { level: "detailed" },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
    };

    expect(result.content[0].text).not.toContain("**Error");
  });

  it("accepts scope parameter", async () => {
    registerMockProvider(tmpDir);

    // Use "." as scope since the temp dir exists
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-9",
      { scope: "." },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
    };

    expect(result.content[0].text).not.toContain("**Error");
  });

  it("includes recover message when refresh is true", async () => {
    registerMockProvider(tmpDir);

    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const tool = getTool(pi, "code_health");

    const result = (await tool.execute(
      "test-10",
      { refresh: true },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
    };

    // Refresh should trigger recovery, which should be reflected in output
    expect(result.content[0].text).not.toContain("**Error");
  });

  it("includes Capability Warnings in Markdown and structured details", async () => {
    const pi = createPiMock();
    codeIntelligenceExtension(pi as never);
    const result = (await getTool(pi, "code_health").execute(
      "capability-warnings",
      { include: ["diagnostics", "servers"] },
      undefined,
      undefined,
      makeCtx({ cwd: tmpDir }),
    )) as {
      content: Array<{ type: string; text: string }>;
      details?: {
        type: "health";
        data: { capabilityWarnings: { hasWarnings: boolean; warnings: unknown[] } | null };
      };
    };

    expect(result.content[0].text).toContain("### Capability Warnings");
    expect(result.details?.data.capabilityWarnings?.hasWarnings).toBe(true);
    expect(result.details?.data.capabilityWarnings?.warnings.length).toBeGreaterThan(0);
  });
});
