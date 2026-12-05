import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { setImmediate as flushInputFrame } from "node:timers/promises";
import {
  type CodeQueryResult,
  type CodeRequestControl,
  getDefaultWorkspaceRuntime,
  throwIfCodeRequestInterrupted,
} from "@mrclrchtr/supi-code-runtime/api";
import {
  type BulkTrackFilesResult,
  type Diagnostic,
  getWorkspaceLspRuntime,
  type WorkspaceLspRuntime,
  type WorkspaceSourceInventory,
} from "@mrclrchtr/supi-lsp/api";
import {
  createPiMock,
  getHandlerOrThrow,
  makeCtx,
  markSupiProjectTrusted,
} from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import codeIntelligenceExtension from "../../../src/extension.ts";
import type {
  HealthData,
  HealthRefreshState,
  HealthWorkflowOutcome,
} from "../../../src/session/health-types.ts";
import { WorkspaceCodeIntelligenceSession } from "../../../src/session/session.ts";
import { registerCiStatusCommand } from "../../../src/ui/status-command.ts";
import type { CiStatusDialog } from "../../../src/ui/status-overlay.ts";
import { createWorkspaceLspRuntimeFake } from "../../helpers/workspace-runtime-fake.ts";

vi.mock("@mrclrchtr/supi-lsp/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mrclrchtr/supi-lsp/api")>();
  return { ...actual, getWorkspaceLspRuntime: vi.fn() };
});

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  getDefaultWorkspaceRuntime().clearAll();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const evidence = {
  requested: 1,
  confirmed: 1,
  unconfirmed: 0,
  failed: 0,
  removed: 0,
  documents: [{ file: "src/warn.ts", status: "confirmed" as const }],
};

function healthOutcome(
  refresh?: HealthRefreshState,
): Extract<HealthWorkflowOutcome, { kind: "completed" }> {
  const historicalEvidence = {
    ...evidence,
    documents: [{ file: "src/historical.ts", status: "confirmed" as const }],
  };
  const data: HealthData = {
    includedSections: ["diagnostics", "servers"],
    semanticState: { kind: "ready" },
    serverInventoryAvailable: true,
    diagnostics: {
      kind: "completed",
      scope: { kind: "tracked-files", filter: null },
      entries: [{ file: "src/historical.ts", errors: 99, warnings: 0 }],
      evidence: historicalEvidence,
    },
    servers: [],
    level: "summary",
    refresh: refresh ?? {
      kind: "completed",
      attemptedAt: 0,
      elapsedMs: 100,
      requestedDiagnosticScope: { kind: "tracked-files", filter: null },
      operationScope: "workspace-runtime",
      attemptedActiveClients: 1,
      restartedClients: 0,
      diagnosticEvidence: historicalEvidence,
      processCrashRecovery: {
        recoveredRoutes: 0,
        skippedRoutes: 0,
        failedRoutes: 0,
        exhaustedRoutes: 0,
        entries: [],
        omittedEntries: 0,
      },
      staleAssessment: { scope: "workspace", suspected: false, matchedFileCount: 0, warning: null },
    },
  };
  return { kind: "completed", data };
}

function readyRuntime() {
  const runtime = {
    peekRemovedTrackedFiles: () => [],
    acknowledgeRemovedTrackedFiles: () => {},
    getProjectServers: vi.fn(() => [
      {
        name: "typescript",
        root: "/project",
        status: "running" as const,
        ready: true,
        fileTypes: ["ts"],
        openFiles: [],
      },
    ]),
    getWorkspaceDiagnosticSummary: vi.fn(() => ({
      current: true,
      evidence,
      entries: [{ file: "src/warn.ts", errors: 0, warnings: 1 }],
    })),
    getOutstandingDiagnosticSummary: vi.fn((severity: number) => ({
      current: true,
      evidence,
      entries:
        severity >= 2
          ? [{ file: "src/warn.ts", total: 1, errors: 0, warnings: 1, information: 0, hints: 0 }]
          : [],
    })),
    getOutstandingDiagnostics: vi.fn(() => ({ current: true, evidence, entries: [] })),
  } satisfies Partial<WorkspaceLspRuntime>;
  // Tests add methods to the returned object later, so it must be the registered runtime.
  const registered = Object.assign(createWorkspaceLspRuntimeFake(runtime), runtime);
  vi.mocked(getWorkspaceLspRuntime).mockReturnValue({ kind: "ready", runtime: registered });
  return registered;
}

function checkableRuntime(files = ["/project/src/clean.ts"]) {
  const service = readyRuntime();
  const checked: string[] = [];
  service.getWorkspaceDiagnosticSummary.mockImplementation(() => ({
    current: true,
    entries: [],
    evidence: {
      requested: checked.length,
      confirmed: checked.length,
      unconfirmed: 0,
      failed: 0,
      removed: 0,
      documents: checked.map((file) => ({ file, status: "confirmed" as const })),
    },
  }));
  return Object.assign(service, {
    scanWorkspaceSources: vi.fn(
      async (): Promise<WorkspaceSourceInventory> => ({
        status: "complete" as const,
        reason: null,
        observedFileCount: files.length,
        files,
      }),
    ),
    bulkTrackFiles: vi.fn(
      async (paths: readonly string[]): Promise<BulkTrackFilesResult> => ({
        outcomes: paths.map((file) => ({ file, kind: "tracked" as const })),
      }),
    ),
    fileDiagnostics: vi.fn(
      async (
        file: string,
        _severity?: number,
        _control?: CodeRequestControl,
      ): Promise<CodeQueryResult<Diagnostic[]>> => {
        if (!checked.includes(file)) checked.push(file);
        return { kind: "completed" as const, data: [] };
      },
    ),
  });
}

async function openStatus(
  options: {
    cwd?: string;
    homeDir?: string;
    session?: Pick<WorkspaceCodeIntelligenceSession, "health">;
    extensionSession?: WorkspaceCodeIntelligenceSession;
  } = {},
) {
  const pi = createPiMock();
  pi.setActiveTools(["code_graph", "code_health", "read"]);
  const ctx = makeCtx({ cwd: options.cwd ?? "/project", isProjectTrusted: () => true });
  const setFooter = vi.fn();
  Object.assign(ctx.ui, { setFooter });
  let dialog: CiStatusDialog | undefined;
  let close: () => void = () => {};
  const requestRender = vi.fn();
  vi.mocked(ctx.ui.custom).mockImplementation(
    (...args: unknown[]) =>
      new Promise((resolve) => {
        const factory = args[0] as (...args: unknown[]) => CiStatusDialog;
        close = () => resolve(undefined);
        dialog = factory(
          { terminal: { rows: 200 }, requestRender },
          ctx.ui.theme,
          undefined,
          close,
        );
      }),
  );
  if (options.extensionSession) {
    const session = options.extensionSession;
    codeIntelligenceExtension(pi, () => session, options.homeDir);
  } else {
    registerCiStatusCommand(pi, options.homeDir, undefined, () => {
      if (!options.session) throw new Error("No test health session");
      return options.session;
    });
  }
  const command = pi.getCommandHandler("supi-ci-status") as (
    args: string,
    context: ReturnType<typeof makeCtx>,
  ) => Promise<void>;
  const pending = command("", ctx);
  await vi.waitFor(() => expect(dialog).toBeDefined());
  const opened = dialog as CiStatusDialog;
  cleanups.push(() => {
    opened.dispose();
    close();
  });
  return {
    pi,
    ctx,
    command,
    pending,
    dialog: opened,
    close: () => close(),
    setFooter,
    requestRender,
    render: () => opened.render(120).join("\n"),
  };
}

describe("/supi-ci-status command", () => {
  it("refreshes health once with caller controls, then observes current evidence passively", async () => {
    const runtime = readyRuntime();
    const health = vi.fn<WorkspaceCodeIntelligenceSession["health"]>(async () => {
      // The later passive view, not the health call's earlier observation, owns evidence.
      runtime.getWorkspaceDiagnosticSummary.mockReturnValue({
        current: true,
        evidence: { ...evidence, requested: 0, confirmed: 0, documents: [] },
        entries: [],
      });
      return { kind: "unavailable", reason: "Health refresh is unavailable here" };
    });
    const status = await openStatus({ session: { health } });
    expect(health).not.toHaveBeenCalled();
    const before = Date.now();
    const reads = runtime.getWorkspaceDiagnosticSummary.mock.calls.length;
    status.dialog.handleInput("h");
    status.dialog.handleInput("h");
    await vi.waitFor(() => expect(status.render()).toContain("Health refresh is unavailable here"));
    expect(health).toHaveBeenCalledOnce();
    expect(health).toHaveBeenCalledWith(
      { refresh: true, include: ["diagnostics", "servers"] },
      { signal: expect.any(AbortSignal), deadline: expect.any(Number) },
    );
    const control = vi.mocked(health).mock.calls[0]?.[1];
    expect(control?.deadline).toBeGreaterThanOrEqual(before + 60_000);
    expect(control?.deadline).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(runtime.getWorkspaceDiagnosticSummary).toHaveBeenCalledTimes(reads + 1);
    expect(status.render()).toContain("No tracked diagnostic evidence.");
    expect(status.render()).not.toContain("src/warn.ts");
  });

  it("uses the extension's session workflow without copying historical health evidence into the view", async () => {
    const runtime = readyRuntime();
    const session = new WorkspaceCodeIntelligenceSession("/project");
    const health = vi.spyOn(session, "health").mockResolvedValue(healthOutcome());
    const status = await openStatus({ extensionSession: session });
    status.dialog.handleInput("h");
    await vi.waitFor(() => expect(status.render()).toContain("Refresh health: completed"));
    expect(health).toHaveBeenCalledOnce();
    expect(status.render()).toMatch(/Refresh health: completed \(\d+\.\ds\)/);
    expect(status.render()).toContain("Action completion is not diagnostic confirmation");
    expect(status.render()).toContain("1/1 confirmed tracked files");
    expect(status.render()).toContain("src/warn.ts");
    expect(status.render()).toContain("typescript: ready");
    expect(status.render()).not.toContain("src/historical.ts");
    expect(status.render()).not.toContain("99 errors");
    expect(status.render()).not.toContain("restarted");
    expect(runtime.getWorkspaceDiagnosticSummary).toHaveBeenCalledTimes(2);
  });

  it("shows relevant route outcomes and limited source discovery separately from current evidence", async () => {
    readyRuntime();
    const outcome = healthOutcome();
    if (outcome.data.refresh.kind !== "completed") throw new Error("Expected refresh fixture");
    const health = vi.fn<WorkspaceCodeIntelligenceSession["health"]>().mockResolvedValue(
      healthOutcome({
        ...outcome.data.refresh,
        processCrashRecovery: {
          recoveredRoutes: 0,
          skippedRoutes: 0,
          failedRoutes: 0,
          exhaustedRoutes: 1,
          entries: [
            {
              name: "python",
              root: "backend",
              outcome: "recovery-exhausted",
              nextAction: "refresh",
            },
          ],
          omittedEntries: 0,
        },
        startupRetry: {
          recoveredRoutes: 0,
          failedRoutes: 1,
          entries: [
            {
              name: "rust",
              root: "../external/engine-alias",
              outcome: "retry-failed",
              nextAction: "refresh",
              failureMessage: "launch failed",
            },
          ],
          omittedEntries: 0,
        },
        sourceTracking: {
          status: "limited",
          reason: "file-limit",
          observedFileCount: 50_001,
          discovered: [],
          tracked: [],
          skipped: [],
          unavailable: [],
          deferred: 4,
        },
      }),
    );
    const status = await openStatus({ session: { health } });
    status.dialog.handleInput("h");
    await vi.waitFor(() => expect(status.render()).toContain("Refresh health: completed"));
    const rendered = status.render().replace(/\s+/g, " ");
    expect(rendered).toContain("python @ backend: recovery exhausted; next: refresh");
    expect(rendered).toContain(
      "rust @ /external/engine-alias: retry failed; next: refresh; launch failed",
    );
    expect(status.render()).toContain("source discovery: limited (file-limit)");
    expect(status.render()).toContain("50001 source files observed");
    expect(status.render()).toContain("4 deferred");
    expect(status.render()).toContain("1/1 confirmed tracked files");
  });

  it.each(["health workflow", "passive snapshot"])(
    "preserves the prior coherent view when %s fails",
    async (stage) => {
      const runtime = readyRuntime();
      const health = vi.fn<WorkspaceCodeIntelligenceSession["health"]>(async () => {
        if (stage === "health workflow") throw new Error("workflow rejected");
        runtime.getProjectServers.mockImplementationOnce(() => {
          throw new Error("snapshot rejected");
        });
        return healthOutcome();
      });
      const status = await openStatus({ session: { health } });
      const reads = runtime.getWorkspaceDiagnosticSummary.mock.calls.length;
      const working = vi.spyOn(status.pi.events, "emit");
      status.dialog.handleInput("h");
      await vi.waitFor(() => expect(status.render()).toContain(`Refresh health failed: ${stage}:`));
      expect(status.render()).toContain("src/warn.ts");
      expect(status.render()).toContain("typescript: ready");
      expect(status.render()).not.toContain("src/historical.ts");
      expect(status.render()).toMatch(/\d+\.\ds elapsed/);
      if (stage === "passive snapshot")
        expect(status.render()).toContain("Action completion is not diagnostic confirmation");
      expect(runtime.getWorkspaceDiagnosticSummary).toHaveBeenCalledTimes(reads);
      expect(working).toHaveBeenCalledWith("supi:working:end", {
        source: "supi-code-intelligence",
      });
      health.mockResolvedValue(healthOutcome());
      status.dialog.handleInput("h");
      await vi.waitFor(() => expect(status.render()).toContain("Refresh health: completed"));
      expect(status.render()).not.toContain("Refresh health failed:");
      health.mockRejectedValueOnce(new Error("later workflow failure"));
      status.dialog.handleInput("h");
      await vi.waitFor(() => expect(status.render()).toContain("later workflow failure"));
      expect(status.render()).not.toContain("Refresh health: completed");
    },
  );

  it("still collects one passive view after a normally returned failed maintenance attempt", async () => {
    const runtime = readyRuntime();
    const health = vi.fn<WorkspaceCodeIntelligenceSession["health"]>().mockResolvedValue(
      healthOutcome({
        kind: "failed",
        attemptedAt: 0,
        elapsedMs: 20,
        requestedDiagnosticScope: { kind: "tracked-files", filter: null },
        operationScope: "workspace-runtime",
        reason: "maintenance failed",
      }),
    );
    const status = await openStatus({ session: { health } });
    status.dialog.handleInput("h");
    await vi.waitFor(() => expect(status.render()).toContain("maintenance failed"));
    expect(status.render()).toContain("Refresh health: failed");
    expect(runtime.getWorkspaceDiagnosticSummary).toHaveBeenCalledTimes(2);
  });

  it("reports an unavailable refresh without presenting the session's historical attempt", async () => {
    readyRuntime();
    const previous = healthOutcome().data.refresh;
    if (previous.kind !== "completed") throw new Error("Expected refresh fixture");
    const health = vi.fn<WorkspaceCodeIntelligenceSession["health"]>().mockResolvedValue(
      healthOutcome({
        kind: "not-attempted",
        reason: "Runtime disabled",
        lastAttempt: previous,
      }),
    );
    const status = await openStatus({ session: { health } });
    status.dialog.handleInput("h");
    await vi.waitFor(() => expect(status.render()).toContain("Refresh health: unavailable"));
    expect(status.render()).toContain("Runtime disabled");
    expect(status.render()).not.toContain("src/historical.ts");
    expect(status.render()).not.toContain("Refresh health: completed");
  });

  it.each(["escape", "toggle", "session_start", "session_shutdown"])(
    "aborts on %s and ignores late workflow results without collecting a snapshot",
    async (close) => {
      const runtime = readyRuntime();
      let finish: (outcome: HealthWorkflowOutcome) => void = () => {};
      const health = vi.fn<WorkspaceCodeIntelligenceSession["health"]>(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const status = await openStatus({ session: { health } });
      const working = vi.spyOn(status.pi.events, "emit");
      const reads = runtime.getWorkspaceDiagnosticSummary.mock.calls.length;
      status.dialog.handleInput("h");
      const control = health.mock.calls[0]?.[1];
      expect(control?.signal?.aborted).toBe(false);
      if (close === "escape") status.dialog.handleInput("\x1b");
      else if (close === "toggle") await status.command("", status.ctx);
      else await getHandlerOrThrow(status.pi, close)({}, status.ctx);
      await status.pending;
      const renders = status.requestRender.mock.calls.length;
      expect(control?.signal?.aborted).toBe(true);
      finish(healthOutcome());
      await flushInputFrame();
      expect(runtime.getWorkspaceDiagnosticSummary).toHaveBeenCalledTimes(reads);
      expect(status.requestRender).toHaveBeenCalledTimes(renders);
      expect(working).toHaveBeenCalledWith("supi:working:end", {
        source: "supi-code-intelligence",
      });
    },
  );

  it("applies the 60-second caller deadline before starting the post-health snapshot", async () => {
    const runtime = readyRuntime();
    const clock = vi.spyOn(Date, "now");
    const health = vi.fn<WorkspaceCodeIntelligenceSession["health"]>(async (_input, control) => {
      if (!control?.deadline) throw new Error("Missing caller deadline");
      clock.mockReturnValue(control.deadline + 1);
      return healthOutcome();
    });
    const status = await openStatus({ session: { health } });
    const reads = runtime.getWorkspaceDiagnosticSummary.mock.calls.length;
    status.dialog.handleInput("h");
    await flushInputFrame();
    expect(status.render()).toContain("Refresh health failed: health workflow:");
    expect(status.render()).toContain("src/warn.ts");
    expect(runtime.getWorkspaceDiagnosticSummary).toHaveBeenCalledTimes(reads);
  });

  it("keeps opening, rendering, details and reload passive", async () => {
    const runtime = checkableRuntime();
    runtime.getWorkspaceDiagnosticSummary.mockReturnValue({
      current: true,
      evidence,
      entries: [{ file: "src/warn.ts", errors: 0, warnings: 1 }],
    });
    const health = vi.fn<WorkspaceCodeIntelligenceSession["health"]>();
    const status = await openStatus({ session: { health } });
    status.render();
    status.dialog.handleInput("\r");
    await vi.waitFor(() => expect(status.render()).toContain("Details: confirmed"));
    expect(runtime.getOutstandingDiagnostics).toHaveBeenCalledOnce();
    status.dialog.handleInput("r");
    await vi.waitFor(() => expect(status.render()).not.toContain("reloading"));
    expect(health).not.toHaveBeenCalled();
    expect(runtime.scanWorkspaceSources).not.toHaveBeenCalled();
    expect(runtime.bulkTrackFiles).not.toHaveBeenCalled();
    expect(runtime.fileDiagnostics).not.toHaveBeenCalled();
  });

  it("checks existing source files explicitly and displays clean filenames without making reload active", async () => {
    const runtime = checkableRuntime();
    const status = await openStatus();
    expect(status.render()).toContain("0/0 confirmed tracked files");
    expect(runtime.scanWorkspaceSources).not.toHaveBeenCalled();
    status.dialog.handleInput("r");
    await vi.waitFor(() => expect(status.render()).not.toContain("reloading"));
    expect(status.render()).toContain("0/0 confirmed tracked files");
    expect(runtime.scanWorkspaceSources).not.toHaveBeenCalled();

    status.dialog.handleInput("c"); // Check diagnostics
    await vi.waitFor(() => expect(status.render()).toContain("src/clean.ts"));
    expect(status.render()).toContain("1/1 confirmed tracked files");
    expect(status.render()).toContain("no errors or warnings");
    expect(runtime.fileDiagnostics).toHaveBeenCalledOnce();
    expect(status.setFooter).not.toHaveBeenCalled();
  });

  it("checks at most 32 files per action and continues with the next batch", async () => {
    const runtime = checkableRuntime(
      Array.from({ length: 33 }, (_, i) => `/project/src/file-${i + 1}.ts`),
    );
    const status = await openStatus();
    status.dialog.handleInput("\x1b[15~");
    await vi.waitFor(() => expect(status.render()).toContain("32/32 confirmed tracked files"));
    expect(runtime.fileDiagnostics).toHaveBeenCalledTimes(32);
    expect(status.render()).toContain("1 remaining in pass");
    status.dialog.handleInput("\x1b[15~");
    await vi.waitFor(() => expect(status.render()).toContain("33/33 confirmed tracked files"));
    expect(runtime.fileDiagnostics).toHaveBeenCalledTimes(33);
    expect(runtime.fileDiagnostics.mock.calls.at(-1)?.[0]).toBe("/project/src/file-33.ts");
    expect(status.render()).toContain("0 remaining in pass");
  });

  it("reports incomplete discovery without treating it as an empty clean workspace", async () => {
    const runtime = checkableRuntime();
    runtime.scanWorkspaceSources.mockResolvedValue({
      status: "limited",
      reason: "filesystem-error",
      observedFileCount: 8,
      files: [],
    });
    const status = await openStatus();
    status.dialog.handleInput("\x1b[15~");
    await vi.waitFor(() =>
      expect(status.render()).toContain("Source discovery incomplete: filesystem-error"),
    );
    expect(status.render()).toContain("unknown remaining");
    expect(status.render()).not.toContain("✓ no issues");
    expect(runtime.bulkTrackFiles).not.toHaveBeenCalled();
    expect(runtime.fileDiagnostics).not.toHaveBeenCalled();
  });

  it("preserves batch progress when source discovery is incomplete between checks", async () => {
    const runtime = checkableRuntime(
      Array.from({ length: 33 }, (_, i) => `/project/src/file-${i + 1}.ts`),
    );
    const status = await openStatus();
    status.dialog.handleInput("c");
    await vi.waitFor(() => expect(status.render()).toContain("32/32 confirmed tracked files"));
    runtime.scanWorkspaceSources.mockResolvedValueOnce({
      status: "limited",
      reason: "filesystem-error",
      observedFileCount: 8,
      files: [],
    });
    status.dialog.handleInput("c");
    await vi.waitFor(() => expect(status.render()).toContain("Source discovery incomplete"));
    status.dialog.handleInput("c");
    await vi.waitFor(() => expect(status.render()).toContain("src/file-33.ts"));
    expect(runtime.fileDiagnostics).toHaveBeenCalledTimes(33);
  });

  it("shows files whose routes cannot check diagnostics without labeling them clean", async () => {
    const runtime = checkableRuntime(["/project/src/unsupported.ts"]);
    runtime.bulkTrackFiles.mockResolvedValue({
      outcomes: [
        {
          file: "/project/src/unsupported.ts",
          kind: "unavailable",
          reason: "No available LSP route",
        },
      ],
    });
    const status = await openStatus();
    status.dialog.handleInput("\x1b[15~");
    await vi.waitFor(() => expect(status.render()).toContain("src/unsupported.ts  unavailable"));
    expect(status.render()).toContain("No available LSP route");
    expect(status.render()).not.toContain("no errors or warnings");
    expect(runtime.fileDiagnostics).not.toHaveBeenCalled();
  });

  it("retains partial check coverage at the deadline and retries the unfinished file next", async () => {
    const runtime = checkableRuntime([
      "/project/src/one.ts",
      "/project/src/two.ts",
      "/project/src/three.ts",
    ]);
    const normalCheck = runtime.fileDiagnostics.getMockImplementation();
    if (!normalCheck) throw new Error("Missing diagnostic service fixture");
    runtime.fileDiagnostics
      .mockImplementationOnce(normalCheck)
      .mockImplementationOnce(async (_file, _severity, control) => {
        throwIfCodeRequestInterrupted({ ...control, deadline: 0 });
        return { kind: "completed", data: [] };
      });
    const status = await openStatus();
    status.dialog.handleInput("\x1b[15~");
    await vi.waitFor(() => expect(status.render()).toContain("Check time limit reached"));
    expect(status.render()).toContain("2 remaining in pass");
    status.dialog.handleInput("\x1b[15~");
    await vi.waitFor(() => expect(status.render()).toContain("3/3 confirmed tracked files"));
    expect(runtime.fileDiagnostics.mock.calls.map(([file]) => file)).toEqual([
      "/project/src/one.ts",
      "/project/src/two.ts",
      "/project/src/two.ts",
      "/project/src/three.ts",
    ]);
  });

  it("aborts the active check on close and starts no more file requests", async () => {
    const runtime = checkableRuntime(["/project/src/one.ts", "/project/src/two.ts"]);
    let signal: AbortSignal | undefined;
    runtime.fileDiagnostics.mockImplementation(
      (_file, _severity, control) =>
        new Promise((_resolve, reject) => {
          signal = control?.signal;
          signal?.addEventListener("abort", () => reject(new Error("Stopped")), { once: true });
        }),
    );
    const status = await openStatus();
    const working = vi.spyOn(status.pi.events, "emit");
    status.dialog.handleInput("\x1b[15~");
    await vi.waitFor(() => expect(signal).toBeDefined());
    status.dialog.handleInput("\x1b[15~");
    expect(runtime.scanWorkspaceSources).toHaveBeenCalledOnce();
    await getHandlerOrThrow(status.pi, "session_shutdown")({}, status.ctx);
    await status.pending;
    await flushInputFrame();
    expect(signal?.aborted).toBe(true);
    expect(runtime.fileDiagnostics).toHaveBeenCalledOnce();
    expect(working).toHaveBeenCalledWith("supi:working:end", { source: "supi-code-intelligence" });
  });

  it("includes warnings without mutating the footer, status, or editor widgets", async () => {
    readyRuntime();
    const status = await openStatus();
    expect(status.render()).toContain("src/warn.ts");
    expect(status.render()).toContain("1 warning");
    expect(status.render()).not.toContain("no issues");
    status.close();
    await status.pending;
    expect(status.setFooter).not.toHaveBeenCalled();
    expect(status.ctx.ui.setStatus).not.toHaveBeenCalled();
    expect(status.ctx.ui.setWidget).not.toHaveBeenCalled();
  });

  it("renders only active code tools, not other tools", async () => {
    vi.mocked(getWorkspaceLspRuntime).mockReturnValue({ kind: "unavailable", reason: "no LSP" });
    const status = await openStatus();
    expect(status.render()).toContain("code_graph");
    expect(status.render()).toContain("code_health");
    expect(status.render()).not.toMatch(/\bread\b/);
  });

  it("closes and disposes the existing interaction when toggled, then allows reopening", async () => {
    readyRuntime();
    const status = await openStatus();
    await status.command("", status.ctx);
    await status.pending;
    const next = status.command("", status.ctx);
    await vi.waitFor(() => expect(status.ctx.ui.custom).toHaveBeenCalledTimes(2));
    status.close();
    await next;
  });

  it("closes the active inspector on session shutdown", async () => {
    readyRuntime();
    const status = await openStatus();
    await getHandlerOrThrow(status.pi, "session_shutdown")({}, status.ctx);
    await status.pending;
    expect(status.setFooter).not.toHaveBeenCalled();
  });

  it("reports custom UI failure and permits another attempt", async () => {
    readyRuntime();
    const pi = createPiMock();
    registerCiStatusCommand(pi);
    const ctx = makeCtx();
    Object.assign(ctx.ui, { setFooter: vi.fn() });
    vi.mocked(ctx.ui.custom).mockRejectedValue(new Error("cannot open inspector"));
    const command = pi.getCommandHandler("supi-ci-status") as (
      args: string,
      ctx: unknown,
    ) => Promise<void>;
    await command("", ctx);
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("cannot open inspector"),
      "error",
    );
    vi.mocked(ctx.ui.custom).mockResolvedValue(undefined);
    await command("", ctx);
    expect(ctx.ui.custom).toHaveBeenCalledTimes(2);
  });

  it("explains that RPC cannot display a terminal inspector", async () => {
    const pi = createPiMock();
    registerCiStatusCommand(pi);
    const ctx = makeCtx({ mode: "rpc", hasUI: true });
    Object.assign(ctx.ui, { setFooter: vi.fn() });
    const command = pi.getCommandHandler("supi-ci-status") as (
      args: string,
      ctx: unknown,
    ) => Promise<void>;
    await command("", ctx);
    expect(ctx.ui.custom).not.toHaveBeenCalled();
    expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("code_health"), "warning");
  });

  it("cancels an opening inspector instead of creating duplicate overlays on rapid toggles", async () => {
    readyRuntime();
    const pi = createPiMock();
    registerCiStatusCommand(pi);
    const ctx = makeCtx();
    const command = pi.getCommandHandler("supi-ci-status") as (
      args: string,
      ctx: unknown,
    ) => Promise<void>;
    const opening = command("", ctx);
    await command("", ctx);
    await opening;
    expect(ctx.ui.custom).not.toHaveBeenCalled();
    await command("", ctx);
    expect(ctx.ui.custom).toHaveBeenCalledOnce();
  });

  it("shows configuration failure inside the inspector", async () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), "status-config-"));
    const homeDir = mkdtempSync(path.join(os.tmpdir(), "status-config-home-"));
    cleanups.push(() => {
      rmSync(cwd, { recursive: true, force: true });
      rmSync(homeDir, { recursive: true, force: true });
    });
    markSupiProjectTrusted(cwd);
    mkdirSync(path.join(cwd, ".pi/supi"), { recursive: true });
    writeFileSync(
      path.join(cwd, ".pi/supi/config.json"),
      JSON.stringify({ lsp: { exclude: ["legacy-generated"] } }),
    );
    vi.mocked(getWorkspaceLspRuntime).mockReturnValue({ kind: "unavailable", reason: "no LSP" });
    const status = await openStatus({ cwd, homeDir });
    expect(status.render()).toContain("Code intelligence configuration failed");
  });
});
