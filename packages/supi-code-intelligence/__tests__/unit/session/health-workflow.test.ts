import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { CapabilityState } from "@mrclrchtr/supi-code-runtime/api";
import type { ProjectServerInfo, WorkspaceLspRuntimeState } from "@mrclrchtr/supi-lsp/api";
import { markSupiProjectTrusted } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CapabilityAdapter } from "../../../src/session/capability-adapter.ts";
import { runHealthWorkflow } from "../../../src/session/health-workflow.ts";
import type { LspMaintenanceState } from "../../../src/substrate/lsp/source-tracking.ts";
import { createWorkspaceLspRuntimeFake } from "../../helpers/workspace-runtime-fake.ts";

let cwd: string;

function emptyMaintenanceState(): LspMaintenanceState {
  return {
    sentinelSnapshot: new Map(),
    sourceBaseline: null,
    createdSourceQueue: [],
  };
}

beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), "health-workflow-"));
  writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ name: "health-test" }));
});

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

function readyRuntime(
  servers: Array<Pick<ProjectServerInfo, "status" | "ready">>,
): WorkspaceLspRuntimeState {
  return {
    kind: "ready",
    runtime: createWorkspaceLspRuntimeFake({
      getProjectServers: () =>
        servers.map((server) => ({
          name: "typescript",
          root: cwd,
          fileTypes: [".ts"],
          openFiles: [],
          ...server,
        })),
    }),
  };
}

function capability(
  lspState: WorkspaceLspRuntimeState,
  semantic: CapabilityState,
): CapabilityAdapter {
  return {
    getLspRuntimeState: () => lspState,
    getCapabilityStates: () => ({
      semantic,
      structural: { kind: "unavailable", reason: "not configured" },
    }),
  } as unknown as CapabilityAdapter;
}

async function run(lspState: WorkspaceLspRuntimeState, semantic: CapabilityState) {
  return runHealthWorkflow(
    { include: ["servers"] },
    {
      cwd,
      capability: capability(lspState, semantic),
      lspController: { getMissingServers: () => [] } as never,
      lastRefreshAttempt: null,
      trackRefreshAttempt: () => undefined,
      maintenanceState: emptyMaintenanceState(),
      updateMaintenanceState: () => undefined,
    },
  );
}

describe("semantic health state", () => {
  it("reports configuration failure without scanning when the automatic policy cannot load", async () => {
    const homeDir = mkdtempSync(path.join(os.tmpdir(), "health-config-home-"));
    markSupiProjectTrusted(cwd);
    mkdirSync(path.join(cwd, ".pi/supi"), { recursive: true });
    writeFileSync(
      path.join(cwd, ".pi/supi/config.json"),
      JSON.stringify({ lsp: { exclude: ["legacy-generated"] } }),
    );

    const outcome = await runHealthWorkflow(
      { include: ["servers"] },
      {
        cwd,
        capability: capability({ kind: "disabled" }, { kind: "disabled" }),
        lspController: null,
        projectTrusted: true,
        homeDir,
        lastRefreshAttempt: null,
        trackRefreshAttempt: () => undefined,
        maintenanceState: emptyMaintenanceState(),
        updateMaintenanceState: () => undefined,
      },
    );

    expect(outcome).toMatchObject({
      kind: "completed",
      data: { capabilityWarnings: { hasWarnings: true } },
    });
    if (outcome.kind === "completed") {
      expect(outcome.data.capabilityWarnings?.warnings).toContainEqual(
        expect.objectContaining({ type: "configuration-error" }),
      );
    }
    rmSync(homeDir, { recursive: true, force: true });
  });

  it("keeps file-scoped server inventory passive", async () => {
    const file = path.join(cwd, "probe.ts");
    writeFileSync(file, "export const probe = true;\n");
    const waitUntilReadyForFile = vi.fn().mockResolvedValue({ kind: "ready" });
    const lspState: WorkspaceLspRuntimeState = {
      kind: "ready",
      runtime: createWorkspaceLspRuntimeFake({
        waitUntilReadyForFile,
        getProjectServers: () => [
          {
            name: "typescript",
            root: cwd,
            fileTypes: ["ts"],
            status: "error",
            ready: false,
            statusReason: "process-crashed",
            openFiles: [],
          },
        ],
      }),
    };

    await runHealthWorkflow(
      { scope: "probe.ts", include: ["servers"], refresh: false },
      {
        cwd,
        capability: capability(lspState, { kind: "pending" }),
        lspController: { getMissingServers: () => [] } as never,
        lastRefreshAttempt: null,
        trackRefreshAttempt: () => undefined,
        maintenanceState: emptyMaintenanceState(),
        updateMaintenanceState: () => undefined,
      },
    );

    expect(waitUntilReadyForFile).not.toHaveBeenCalled();
  });

  /** Run a diagnostics call on a runtime that records evidence reads and fails them. */
  async function runRecordingHealth(options: {
    sourcesChanged: boolean;
    scope?: string;
    refresh?: boolean;
  }): Promise<string[]> {
    const calls: string[] = [];
    const runtime = new Proxy(
      {
        reconcileWorkspaceFiles: async () => {
          calls.push("reconcileWorkspaceFiles");
          return options.sourcesChanged;
        },
        refreshOpenDiagnostics: async () => {
          calls.push("refreshOpenDiagnostics");
          throw new Error("refresh failed");
        },
        getProjectServers: () => [],
        waitUntilReadyForFile: async () => ({ kind: "unavailable", reason: "not under test" }),
      } as Record<string, unknown>,
      {
        get(target, property) {
          if (typeof property !== "string" || property in target) {
            return target[property as string];
          }
          if (property === "then") return undefined;
          return () => {
            calls.push(property);
            throw new Error("diagnostic evidence read");
          };
        },
      },
    );
    // biome-ignore lint/plugin/noUntypedLspFake: the Proxy records every member access, so it cannot be a typed fake.
    const lspState = { kind: "ready", runtime } as unknown as WorkspaceLspRuntimeState;
    await runHealthWorkflow(
      {
        include: ["diagnostics"],
        refresh: options.refresh ?? false,
        ...(options.scope ? { scope: options.scope } : {}),
      },
      {
        cwd,
        capability: capability(lspState, { kind: "ready" }),
        lspController: { getMissingServers: () => [] } as never,
        lastRefreshAttempt: null,
        trackRefreshAttempt: () => undefined,
        maintenanceState: emptyMaintenanceState(),
        updateMaintenanceState: () => undefined,
      },
    );
    return calls;
  }

  it("reports outside source changes before a passive workspace diagnostic snapshot", async () => {
    const calls = await runRecordingHealth({ sourcesChanged: false });

    expect(calls[0]).toBe("reconcileWorkspaceFiles");
    expect(calls.length).toBeGreaterThan(1);
    expect(calls).not.toContain("refreshOpenDiagnostics");
  });

  it("re-confirms open documents before the snapshot only after reported changes", async () => {
    const calls = await runRecordingHealth({ sourcesChanged: true });

    // A failed re-confirmation still yields the snapshot instead of failing the call.
    expect(calls.slice(0, 2)).toEqual(["reconcileWorkspaceFiles", "refreshOpenDiagnostics"]);
    expect(calls.length).toBeGreaterThan(2);
  });

  it("does not re-confirm for a live file request", async () => {
    const file = path.join(cwd, "probe.ts");
    writeFileSync(file, "export const probe = true;\n");

    const calls = await runRecordingHealth({ sourcesChanged: true, scope: "probe.ts" });

    expect(calls[0]).toBe("reconcileWorkspaceFiles");
    expect(calls).not.toContain("refreshOpenDiagnostics");
  });

  it("lets a concrete ready project server override lagging pending publication", async () => {
    const outcome = await run(readyRuntime([{ status: "running", ready: true }]), {
      kind: "pending",
    });

    expect(outcome).toMatchObject({
      kind: "completed",
      data: { semanticState: { kind: "ready" } },
    });
  });

  it("reports pending when a ready runtime owner has no active ready server", async () => {
    const outcome = await run(readyRuntime([]), { kind: "pending" });

    expect(outcome).toMatchObject({
      kind: "completed",
      data: {
        semanticState: {
          kind: "pending",
          reason: "No active, ready project servers",
        },
      },
    });
  });

  it.each([
    [
      "pending",
      { kind: "pending" } as const,
      { kind: "pending" } as const,
      { kind: "pending" as const },
    ],
    [
      "inactive",
      { kind: "inactive", runtime: createWorkspaceLspRuntimeFake() } as const,
      { kind: "inactive" } as const,
      { kind: "inactive" as const },
    ],
    [
      "disabled",
      { kind: "disabled" } as const,
      { kind: "disabled" } as const,
      { kind: "disabled" as const },
    ],
    [
      "unavailable",
      { kind: "unavailable", reason: "server failed" } as const,
      { kind: "unavailable", reason: "server failed" } as const,
      { kind: "unavailable" as const, reason: "server failed" },
    ],
  ])("preserves the %s lifecycle branch", async (_label, lspState, semanticState, expected) => {
    const outcome = await run(lspState, semanticState);

    expect(outcome).toMatchObject({ kind: "completed", data: { semanticState: expected } });
  });
});
