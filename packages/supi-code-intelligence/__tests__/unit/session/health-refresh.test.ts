import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type CapabilityState, completedCodeQuery } from "@mrclrchtr/supi-code-runtime/api";
import {
  type RecoverDiagnosticsResult,
  syncWorkspaceSentinelSnapshot,
  type WorkspaceLspRuntime,
  type WorkspaceLspRuntimeState,
} from "@mrclrchtr/supi-lsp/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CapabilityAdapter } from "../../../src/session/capability-adapter.ts";
import type { HealthRefreshAttempt } from "../../../src/session/health-types.ts";
import { runHealthWorkflow } from "../../../src/session/health-workflow.ts";
import type { LspMaintenanceState } from "../../../src/substrate/lsp/source-tracking.ts";
import { createWorkspaceLspRuntimeFake } from "../../helpers/workspace-runtime-fake.ts";

let cwd: string;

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

function emptyMaintenanceState(): LspMaintenanceState {
  return {
    sentinelSnapshot: new Map(),
    sourceBaseline: null,
    createdSourceQueue: [],
  };
}

beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), "health-refresh-"));
});

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

function readyRuntime(overrides: Record<string, unknown> = {}): WorkspaceLspRuntime {
  return createWorkspaceLspRuntimeFake({
    peekRemovedTrackedFiles: () => [],
    acknowledgeRemovedTrackedFiles: () => {},
    getProjectServers: () => [
      {
        name: "typescript",
        root: cwd,
        fileTypes: ["ts"],
        status: "running",
        ready: true,
        openFiles: [],
      },
    ],
    getOutstandingDiagnostics: () => ({
      entries: [],
      current: true,
      evidence: emptyEvidence(),
    }),
    reconcileWorkspaceFiles: async () => false,
    getWorkspaceDiagnosticSummary: () => ({
      entries: [],
      current: true,
      evidence: emptyEvidence(),
    }),
    pruneMissingFiles: () => [],
    refreshOpenDiagnostics: async () => emptyEvidence(),
    scanWorkspaceSources: vi.fn().mockResolvedValue({
      status: "complete" as const,
      reason: null,
      observedFileCount: 0,
      files: [],
    }),
    bulkTrackFiles: async () => ({ outcomes: [] }),
    syncWorkspaceSentinelSnapshot: (previous: Map<string, number>) =>
      syncWorkspaceSentinelSnapshot(cwd, previous),
    isSupportedSourceFile: () => true,
    trackFile: async () => true,
    closeFile: () => undefined,
    noteWorkspaceChanges: () => undefined,
    // No diagnosticReport: the workflow then projects the runtime snapshot, which several
    // tests here exercise. The real manager always returns a report.
    recoverDiagnostics: vi.fn(
      async () =>
        ({
          attemptedClients: 0,
          restartedClients: 0,
          diagnosticEvidence: emptyEvidence(),
          staleAssessment: { suspected: false, matchedFiles: [], warning: null },
        }) as unknown as RecoverDiagnosticsResult,
    ),
    ...overrides,
  });
}

function capability(lspState: WorkspaceLspRuntimeState): CapabilityAdapter {
  const semantic: CapabilityState =
    lspState.kind === "unavailable"
      ? { kind: "unavailable", reason: lspState.reason }
      : { kind: "ready" };
  return {
    getLspRuntimeState: () => lspState,
    getCapabilityStates: () => ({
      semantic,
      structural: { kind: "unavailable", reason: "not configured" },
    }),
  } as unknown as CapabilityAdapter;
}

async function run(
  lspState: WorkspaceLspRuntimeState,
  input: Record<string, unknown>,
  lastRefreshAttempt: HealthRefreshAttempt | null = null,
  control?: Parameters<typeof runHealthWorkflow>[2],
) {
  const trackRefreshAttempt = vi.fn();
  const outcome = await runHealthWorkflow(
    input,
    {
      cwd,
      capability: capability(lspState),
      lspController: { getMissingServers: () => [] } as never,
      lastRefreshAttempt,
      trackRefreshAttempt,
      maintenanceState: emptyMaintenanceState(),
      updateMaintenanceState: vi.fn(),
    },
    control,
  );
  return { outcome, trackRefreshAttempt };
}

describe("code_health refresh evidence", () => {
  it("propagates final refresh evidence into partial workspace health", async () => {
    const evidence = {
      requested: 2,
      confirmed: 1,
      unconfirmed: 1,
      failed: 0,
      removed: 0,
      documents: [
        { file: "src/confirmed.ts", status: "confirmed" as const },
        { file: "src/unconfirmed.ts", status: "unconfirmed" as const },
      ],
    };
    const runtime = readyRuntime({
      reconcileWorkspaceFiles: async () => {},
      getWorkspaceDiagnosticSummary: () => ({
        entries: [],
        current: false,
        evidence,
      }),
      recoverDiagnostics: async () => ({
        attemptedClients: 1,
        restartedClients: 0,
        diagnosticEvidence: evidence,
        staleAssessment: { suspected: false, matchedFiles: [], warning: null },
      }),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["diagnostics"], refresh: true },
    );

    expect(runtime.scanWorkspaceSources).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        diagnostics: {
          kind: "partial",
          evidence,
          reason:
            "Diagnostic evidence is partial: 2 requested, 1 confirmed, 1 unconfirmed, 0 failed, 0 removed. Unconfirmed documents have no request-based confirmation.",
        },
        refresh: { kind: "completed", diagnosticEvidence: evidence },
      },
    });
  });

  it("clears an initial refresh failure after stale-file refresh succeeds", async () => {
    const evidence = {
      requested: 1,
      confirmed: 1,
      unconfirmed: 0,
      failed: 0,
      removed: 0,
      documents: [{ file: "src/a.ts", status: "confirmed" as const }],
    };
    const refreshOpenDiagnostics = vi
      .fn()
      .mockRejectedValueOnce(new Error("initial refresh failed"))
      .mockResolvedValueOnce(evidence);
    const runtime = readyRuntime({
      refreshOpenDiagnostics,
      closeFile: vi.fn(),
      trackFile: vi.fn().mockResolvedValue(true),
      getOutstandingDiagnostics: () => ({
        entries: [
          {
            file: "src/a.ts",
            diagnostics: [
              {
                message: "Cannot find module 'x'",
                severity: 1,
                range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
              },
            ],
          },
        ],
        current: false,
        evidence,
      }),
      reconcileWorkspaceFiles: async () => {},
      getWorkspaceDiagnosticSummary: () => ({ entries: [], current: false, evidence }),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: { kind: "completed" },
        diagnostics: { evidence },
      },
    });
    expect(refreshOpenDiagnostics).toHaveBeenCalledTimes(2);
  });

  it("reuses maintenance evidence in the recovery pass instead of a second refresh", async () => {
    const evidence = {
      requested: 2,
      confirmed: 2,
      unconfirmed: 0,
      failed: 0,
      removed: 0,
      documents: [
        { file: "src/a.ts", status: "confirmed" as const },
        { file: "src/b.ts", status: "confirmed" as const },
      ],
    };
    const refreshOpenDiagnostics = vi.fn(async () => evidence);
    const recoverDiagnostics = vi.fn(async () => ({
      attemptedClients: 1,
      restartedClients: 0,
      diagnosticEvidence: evidence,
      staleAssessment: { suspected: false, matchedFiles: [], warning: null },
    }));
    const runtime = readyRuntime({ refreshOpenDiagnostics, recoverDiagnostics });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: { kind: "completed", diagnosticEvidence: evidence },
        diagnostics: { evidence },
      },
    });
    // The maintenance pass refreshes once; the recovery pass reuses its evidence.
    expect(refreshOpenDiagnostics).toHaveBeenCalledTimes(1);
    expect(recoverDiagnostics).toHaveBeenCalledWith(
      expect.objectContaining({
        restartIfStillStale: true,
        initialEvidence: evidence,
        processCrashDemand: { explicit: true },
      }),
    );
  });

  it("preserves process-crash recovery separately from stale restarts", async () => {
    const evidence = emptyEvidence();
    const runtime = readyRuntime({
      recoverDiagnostics: async () => ({
        attemptedClients: 1,
        restartedClients: 0,
        processCrashRecovery: {
          recoveredRoutes: 1,
          skippedRoutes: 0,
          failedRoutes: 0,
          exhaustedRoutes: 0,
          entries: [{ name: "typescript", root: ".", outcome: "recovered" }],
          omittedEntries: 0,
        },
        diagnosticEvidence: evidence,
        staleAssessment: { suspected: false, matchedFiles: [], warning: null },
      }),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: {
          kind: "completed",
          restartedClients: 0,
          processCrashRecovery: {
            recoveredRoutes: 1,
            skippedRoutes: 0,
            failedRoutes: 0,
            exhaustedRoutes: 0,
            entries: [{ name: "typescript", root: ".", outcome: "recovered" }],
            omittedEntries: 0,
          },
        },
      },
    });
  });

  it("passes directory scope as explicit process-crash diagnostic demand", async () => {
    const directory = path.join(cwd, "src");
    mkdirSync(directory);
    const evidence = emptyEvidence();
    const recoverDiagnostics = vi.fn(async () => ({
      attemptedClients: 0,
      restartedClients: 0,
      diagnosticEvidence: evidence,
      staleAssessment: { suspected: false, matchedFiles: [], warning: null },
    }));
    const runtime = readyRuntime({ recoverDiagnostics });

    await run(
      { kind: "ready", runtime },
      { scope: "src", include: ["diagnostics"], refresh: true },
    );

    expect(recoverDiagnostics).toHaveBeenCalledWith(
      expect.objectContaining({ processCrashDemand: { explicit: true, scopes: [directory] } }),
    );
  });

  it("uses the final diagnostic report instead of the stale runtime snapshot", async () => {
    const refreshEvidence = {
      requested: 2,
      confirmed: 2,
      unconfirmed: 0,
      failed: 0,
      removed: 0,
      documents: [
        { file: "src/a.ts", status: "confirmed" as const },
        { file: "src/new.ts", status: "confirmed" as const },
      ],
    };
    const newDiagnostic = {
      message: "Type 'string' is not assignable to type 'number'.",
      severity: 1,
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
    };
    const finalReport = {
      summary: {
        entries: [
          { file: "src/a.ts", errors: 1, warnings: 0 },
          { file: "src/new.ts", errors: 1, warnings: 0 },
        ],
        current: true,
        evidence: refreshEvidence,
      },
      outstanding: {
        entries: [
          { file: "src/a.ts", diagnostics: [newDiagnostic] },
          { file: "src/new.ts", diagnostics: [newDiagnostic] },
        ],
        current: true,
        evidence: refreshEvidence,
      },
    };
    const runtime = readyRuntime({
      reconcileWorkspaceFiles: async () => {},
      getWorkspaceDiagnosticSummary: vi.fn(() => {
        throw new Error("stale runtime snapshot must not be read");
      }),
      refreshOpenDiagnostics: async () => refreshEvidence,
      getOutstandingDiagnostics: vi.fn(() => {
        throw new Error("stale runtime snapshot must not be read");
      }),
      recoverDiagnostics: async () => ({
        attemptedClients: 1,
        restartedClients: 0,
        diagnosticEvidence: refreshEvidence,
        diagnosticReport: finalReport,
        staleAssessment: { suspected: false, matchedFiles: [], warning: null },
      }),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        diagnostics: {
          kind: "completed",
          entries: [
            { file: path.join(cwd, "src/a.ts"), errors: 1, warnings: 0 },
            { file: path.join(cwd, "src/new.ts"), errors: 1, warnings: 0 },
          ],
          evidence: refreshEvidence,
        },
      },
    });
  });

  it("uses final detailed diagnostics from a restarted client report", async () => {
    const evidence = {
      requested: 2,
      confirmed: 2,
      unconfirmed: 0,
      failed: 0,
      removed: 0,
      documents: [
        { file: "src/a.ts", status: "confirmed" as const },
        { file: "src/new.ts", status: "confirmed" as const },
      ],
    };
    const finalReport = {
      summary: {
        entries: [{ file: "src/new.ts", errors: 1, warnings: 0 }],
        current: true,
        evidence,
      },
      outstanding: {
        entries: [
          {
            file: "src/new.ts",
            diagnostics: [
              {
                message: "New diagnostic after client restart",
                severity: 1,
                source: "typescript",
                range: { start: { line: 2, character: 0 }, end: { line: 2, character: 1 } },
              },
            ],
          },
        ],
        current: true,
        evidence,
      },
    };
    const runtime = readyRuntime({
      reconcileWorkspaceFiles: async () => {},
      getWorkspaceDiagnosticSummary: vi.fn(() => {
        throw new Error("stale runtime snapshot must not be read");
      }),
      getOutstandingDiagnostics: vi.fn(() => {
        throw new Error("stale runtime snapshot must not be read");
      }),
      refreshOpenDiagnostics: async () => evidence,
      recoverDiagnostics: async () => ({
        attemptedClients: 1,
        restartedClients: 1,
        diagnosticEvidence: evidence,
        diagnosticReport: finalReport,
        staleAssessment: { suspected: false, matchedFiles: [], warning: null },
      }),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["diagnostics"], refresh: true, level: "detailed" },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: { kind: "completed", restartedClients: 1 },
        diagnostics: {
          kind: "completed",
          entries: [
            {
              file: path.join(cwd, "src/new.ts"),
              errors: 1,
              warnings: 0,
              messages: [
                expect.objectContaining({
                  message: "New diagnostic after client restart",
                  line: 3,
                }),
              ],
            },
          ],
          evidence,
        },
      },
    });
  });

  it("reports a failed workspace refresh when the host refresh rejects", async () => {
    const refreshOpenDiagnostics = vi.fn(async () => {
      throw new Error("host refresh failed");
    });
    const recoverDiagnostics = vi.fn();
    const runtime = readyRuntime({ refreshOpenDiagnostics, recoverDiagnostics });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: { kind: "failed", reason: "host refresh failed" },
      },
    });
    expect(recoverDiagnostics).not.toHaveBeenCalled();
  });

  it("rethrows an interruption instead of recording a failed attempt", async () => {
    const controller = new AbortController();
    const refreshOpenDiagnostics = vi.fn(async () => {
      controller.abort(new Error("cancelled mid-refresh"));
      throw controller.signal.reason;
    });
    const runtime = readyRuntime({ refreshOpenDiagnostics });

    await expect(
      run({ kind: "ready", runtime }, { include: ["diagnostics"], refresh: true }, null, {
        signal: controller.signal,
      }),
    ).rejects.toThrow("cancelled mid-refresh");
  });

  it("keeps removed evidence from maintenance after the final report prunes the file", async () => {
    // Production order: maintenance refresh records the deletion, then recovery
    // captures its final report after pruneMissingFiles(), without the file.
    const removedEvidence = {
      requested: 2,
      confirmed: 1,
      unconfirmed: 0,
      failed: 0,
      removed: 1,
      documents: [
        { file: "src/a.ts", status: "confirmed" as const },
        { file: "src/deleted.ts", status: "removed" as const },
      ],
    };
    const prunedEvidence = {
      requested: 1,
      confirmed: 1,
      unconfirmed: 0,
      failed: 0,
      removed: 0,
      documents: [{ file: "src/a.ts", status: "confirmed" as const }],
    };
    const runtime = readyRuntime({
      refreshOpenDiagnostics: async () => removedEvidence,
      recoverDiagnostics: async () => ({
        attemptedClients: 1,
        restartedClients: 0,
        diagnosticEvidence: emptyEvidence(),
        diagnosticReport: {
          summary: { entries: [], current: true, evidence: prunedEvidence },
          outstanding: { entries: [], current: true, evidence: prunedEvidence },
        },
        staleAssessment: { suspected: false, matchedFiles: [], warning: null },
      }),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: { kind: "completed", diagnosticEvidence: removedEvidence },
        diagnostics: {
          kind: "partial",
          evidence: removedEvidence,
          reason: expect.stringContaining("Removed since last tracked: `src/deleted.ts`"),
        },
      },
    });
  });

  it("keeps failed stale-module recovery evidence after a re-open failure", async () => {
    const failedEvidence = {
      requested: 1,
      confirmed: 0,
      unconfirmed: 0,
      failed: 1,
      removed: 0,
      documents: [{ file: "src/a.ts", status: "failed" as const }],
    };
    const confirmedEvidence = {
      requested: 1,
      confirmed: 1,
      unconfirmed: 0,
      failed: 0,
      removed: 0,
      documents: [{ file: "src/a.ts", status: "confirmed" as const }],
    };
    const refreshOpenDiagnostics = vi
      .fn()
      .mockResolvedValueOnce(confirmedEvidence)
      .mockRejectedValueOnce(new Error("refresh failed"));
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    writeFileSync(path.join(cwd, "src/a.ts"), "export {};");
    expect(existsSync(path.join(cwd, "src/a.ts"))).toBe(true);
    const runtime = readyRuntime({
      refreshOpenDiagnostics,
      getOutstandingDiagnostics: () => ({
        entries: [
          {
            file: path.join(cwd, "src/a.ts"),
            diagnostics: [
              {
                message: "Cannot find module 'missing'",
                severity: 1,
                range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
              },
            ],
          },
        ],
        current: true,
        evidence: confirmedEvidence,
      }),
      trackFile: async () => false,
      closeFile: vi.fn(),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: { kind: "completed", diagnosticEvidence: failedEvidence },
        diagnostics: { kind: "partial", evidence: failedEvidence },
      },
    });
  });

  it("preserves refresh evidence when snapshot projection fails", async () => {
    const evidence = {
      requested: 1,
      confirmed: 0,
      unconfirmed: 0,
      failed: 1,
      removed: 0,
      documents: [{ file: "src/a.ts", status: "failed" as const }],
    };
    const runtime = readyRuntime({
      refreshOpenDiagnostics: async () => evidence,
      reconcileWorkspaceFiles: async () => {},
      getWorkspaceDiagnosticSummary: () => {
        throw new Error("snapshot projection failed");
      },
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        diagnostics: {
          kind: "unavailable",
          evidence,
          reason: "snapshot projection failed",
        },
      },
    });
  });

  it("reports a zero-client refresh as a completed no-op, not recovery", async () => {
    const { outcome, trackRefreshAttempt } = await run(
      { kind: "ready", runtime: readyRuntime() },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: {
          kind: "completed",
          attemptedActiveClients: 0,
          restartedClients: 0,
          operationScope: "workspace-runtime",
          diagnosticEvidence: emptyEvidence(),
        },
      },
    });
    expect(trackRefreshAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "completed", attemptedActiveClients: 0 }),
    );
  });

  it("records elapsed time in the workspace refresh attempt telemetry", async () => {
    const { trackRefreshAttempt } = await run(
      { kind: "ready", runtime: readyRuntime() },
      { include: ["diagnostics"], refresh: true },
    );

    expect(trackRefreshAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "completed",
        operationScope: "workspace-runtime",
        elapsedMs: expect.any(Number),
      }),
    );
  });

  it("preserves refresh evidence when semantic readiness is later unavailable", async () => {
    const removedEvidence = {
      requested: 1,
      confirmed: 0,
      unconfirmed: 0,
      failed: 0,
      removed: 1,
      documents: [{ file: "src/deleted.ts", status: "removed" as const }],
    };
    const runtime = readyRuntime({
      getProjectServers: () => [
        {
          name: "typescript",
          root: cwd,
          fileTypes: ["ts"],
          status: "running",
          ready: false,
        },
      ],
      refreshOpenDiagnostics: async () => removedEvidence,
      recoverDiagnostics: async () => ({
        attemptedClients: 0,
        restartedClients: 0,
        diagnosticEvidence: emptyEvidence(),
        staleAssessment: { suspected: false, matchedFiles: [], warning: null },
      }),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        diagnostics: {
          kind: "unavailable",
          evidence: removedEvidence,
        },
      },
    });
  });

  it("keeps evidence from an inactive runtime owner", async () => {
    const evidence = {
      requested: 1,
      confirmed: 0,
      unconfirmed: 0,
      failed: 1,
      removed: 0,
      documents: [{ file: "src/a.ts", status: "failed" as const }],
    };
    const runtime = readyRuntime({
      reconcileWorkspaceFiles: async () => {},
      getWorkspaceDiagnosticSummary: () => ({
        entries: [],
        current: false,
        evidence,
      }),
    });

    const { outcome } = await run({ kind: "inactive", runtime }, { include: ["diagnostics"] });

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        semanticState: { kind: "inactive" },
        diagnostics: { kind: "unavailable", evidence },
      },
    });
  });

  it("uses a file-scoped refresh path for an exact file", async () => {
    const file = path.join(cwd, "source.ts");
    writeFileSync(file, "export const value = 1;\n");
    const refreshOpenDiagnostics = vi.fn(async () => emptyEvidence());
    const recoverDiagnostics = vi.fn(async () => ({
      attemptedClients: 1,
      restartedClients: 0,
      diagnosticEvidence: emptyEvidence(),
      staleAssessment: { suspected: false, matchedFiles: [], warning: null },
    }));
    const fileDiagnostics = vi.fn(async () => completedCodeQuery([]));
    const runtime = readyRuntime({
      refreshOpenDiagnostics,
      recoverDiagnostics,
      fileDiagnostics,
      waitUntilReadyForFile: vi.fn(async () => ({
        kind: "ready",
        startupRetry: {
          recoveredRoutes: 1,
          failedRoutes: 0,
          entries: [{ name: "typescript", root: ".", outcome: "recovered" }],
          omittedEntries: 0,
        },
        processCrashRecovery: {
          recoveredRoutes: 1,
          skippedRoutes: 0,
          failedRoutes: 0,
          exhaustedRoutes: 0,
          entries: [{ name: "typescript", root: ".", outcome: "recovered" }],
          omittedEntries: 0,
        },
      })),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { scope: file, include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: {
          kind: "completed",
          operationScope: "file-runtime",
          attemptedActiveClients: 1,
          startupRetry: {
            recoveredRoutes: 1,
            failedRoutes: 0,
            entries: [{ name: "typescript", root: ".", outcome: "recovered" }],
            omittedEntries: 0,
          },
          processCrashRecovery: {
            recoveredRoutes: 1,
            skippedRoutes: 0,
            failedRoutes: 0,
            exhaustedRoutes: 0,
            entries: [{ name: "typescript", root: ".", outcome: "recovered" }],
            omittedEntries: 0,
          },
        },
        diagnostics: { kind: "completed" },
      },
    });
    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: {
          staleAssessment: {
            scope: "file",
            suspected: null,
            matchedFileCount: 0,
          },
        },
      },
    });
    expect(fileDiagnostics).toHaveBeenCalledTimes(1);
    expect(runtime.waitUntilReadyForFile).toHaveBeenCalledWith(
      file,
      { retryFailedRoute: true },
      undefined,
    );
    expect(runtime.scanWorkspaceSources).not.toHaveBeenCalled();
    expect(refreshOpenDiagnostics).not.toHaveBeenCalled();
    expect(recoverDiagnostics).not.toHaveBeenCalled();
  });

  it("records bounded file readiness as pending instead of a no-op", async () => {
    const file = path.join(cwd, "source.ts");
    writeFileSync(file, "export const value = 1;\n");
    const runtime = readyRuntime({
      waitUntilReadyForFile: vi.fn(async () => ({ kind: "timeout" })),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { scope: file, include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        semanticState: { kind: "pending" },
        refresh: {
          kind: "completed",
          operationScope: "file-runtime",
          attemptedActiveClients: 0,
          fileReadiness: "pending",
        },
      },
    });
  });

  it("rejects a file-scoped refresh when the caller is already aborted", async () => {
    const file = path.join(cwd, "source.ts");
    writeFileSync(file, "export const value = 1;\n");
    const trackFile = vi.fn(async () => true);
    const runtime = readyRuntime({
      getOutstandingDiagnostics: () => ({
        entries: [
          {
            file: "source.ts",
            diagnostics: [
              {
                message: "stale",
                range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
              },
            ],
          },
        ],
        current: true,
        evidence: emptyEvidence(),
      }),
      trackFile,
      waitUntilReadyForFile: vi.fn(async () => ({ kind: "ready" })),
    });
    const controller = new AbortController();
    controller.abort(new Error("cancelled before maintenance"));

    await expect(
      run(
        { kind: "ready", runtime },
        { scope: file, include: ["diagnostics"], refresh: true },
        null,
        { signal: controller.signal },
      ),
    ).rejects.toThrow("cancelled before maintenance");

    expect(trackFile).not.toHaveBeenCalled();
  });

  it("does not discard cached diagnostics for a sentinel-only file refresh", async () => {
    const file = path.join(cwd, "source.ts");
    writeFileSync(file, "export const value = 1;\n");
    const closeFile = vi.fn();
    const runtime = readyRuntime({
      getOutstandingDiagnostics: () => ({
        entries: [],
        current: false,
        evidence: emptyEvidence(),
      }),
      closeFile,
      waitUntilReadyForFile: async () => ({ kind: "ready" }),
      fileDiagnostics: async () => ({
        kind: "partial",
        data: [],
        reason: "Cached diagnostics are partial evidence.",
      }),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { scope: file, include: ["diagnostics"], refresh: true },
    );

    expect(closeFile).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      kind: "completed",
      data: { diagnostics: { kind: "partial" } },
    });
  });

  it("records the file scope when a file refresh attempt fails", async () => {
    const file = path.join(cwd, "source.ts");
    writeFileSync(file, "export const value = 1;\n");
    const runtime = readyRuntime({
      getOutstandingDiagnostics: () => {
        throw new Error("file maintenance failed");
      },
      waitUntilReadyForFile: async () => ({ kind: "ready" }),
    });

    const { outcome } = await run(
      { kind: "ready", runtime },
      { scope: file, include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: {
          kind: "failed",
          operationScope: "file-runtime",
          reason: "file maintenance failed",
        },
      },
    });
  });

  it("records a failed recovery attempt instead of collapsing it into no recovery", async () => {
    const { outcome, trackRefreshAttempt } = await run(
      {
        kind: "ready",
        runtime: readyRuntime({
          recoverDiagnostics: async () => Promise.reject(new Error("restart failed")),
        }),
      },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: { refresh: { kind: "failed", reason: "restart failed" } },
    });
    expect(trackRefreshAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "failed", reason: "restart failed" }),
    );
  });

  it("reports refresh as not attempted when no ready runtime exists", async () => {
    const { outcome, trackRefreshAttempt } = await run(
      { kind: "unavailable", reason: "server crashed" },
      { include: ["diagnostics"], refresh: true },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        refresh: { kind: "not-attempted", reason: "LSP runtime unavailable — server crashed" },
      },
    });
    expect(trackRefreshAttempt).not.toHaveBeenCalled();
  });

  it("runs explicit route recovery for a servers-only refresh", async () => {
    const runtime = readyRuntime();
    const { outcome } = await run(
      { kind: "ready", runtime },
      { include: ["servers"], refresh: true },
    );

    expect(outcome).toMatchObject({ kind: "completed", data: { refresh: { kind: "completed" } } });
    expect(runtime.recoverDiagnostics).toHaveBeenCalledWith(
      expect.objectContaining({ processCrashDemand: { explicit: true } }),
    );
  });
});
