import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { HealthData } from "../../../../src/session/health-types.ts";
import { renderHealthResult } from "../../../../src/tool/code_health/markdown.ts";
import {
  assembleHealthResult,
  finishHealthResult,
} from "../../../../src/tool/code_health/result.ts";
import { boundCodeToolResult } from "../../../../src/tool/infra/truncate.ts";

function cleanEvidence() {
  return {
    requested: 0,
    confirmed: 0,
    unconfirmed: 0,
    failed: 0,
    removed: 0,
    documents: [],
  } as const;
}

function emptyProcessCrashRecovery() {
  return {
    recoveredRoutes: 0,
    skippedRoutes: 0,
    failedRoutes: 0,
    exhaustedRoutes: 0,
    entries: [],
    omittedEntries: 0,
  } as const;
}

function fileEvidence(status: "confirmed" | "unconfirmed" | "failed") {
  return {
    requested: 1,
    confirmed: status === "confirmed" ? 1 : 0,
    unconfirmed: status === "unconfirmed" ? 1 : 0,
    failed: status === "failed" ? 1 : 0,
    removed: 0,
    documents: [{ file: "/repo/src/a.ts", status }],
  } as const;
}

function makeHealthData(overrides: Partial<HealthData> = {}): HealthData {
  return {
    includedSections: ["diagnostics", "servers"],
    semanticState: { kind: "ready" },
    serverInventoryAvailable: true,
    structuralAvailable: false,
    structuralStatus: "unavailable — no tree-sitter",
    diagnostics: {
      kind: "completed",
      scope: { kind: "tracked-files", filter: null },
      entries: [],
      evidence: cleanEvidence(),
    },
    servers: [],
    refresh: {
      kind: "not-requested",
      reason: "Refresh was not requested.",
      lastAttempt: null,
    },
    level: "summary",
    ...overrides,
  };
}

describe("code_health result assembly", () => {
  it("separates complete disabled server status from unavailable semantic diagnostics", () => {
    const data = makeHealthData({
      includedSections: ["diagnostics", "servers"],
      semanticState: { kind: "disabled", reason: "Disabled by configuration" },
      diagnostics: {
        kind: "unavailable",
        scope: { kind: "tracked-files", filter: null },
        entries: [],
        evidence: cleanEvidence(),
        reason: "Disabled by configuration",
      },
      servers: [],
    });
    const assembly = assembleHealthResult(data);
    const markdown = renderHealthResult(assembly, "/repo");

    expect(assembly.details.sections).toEqual([
      expect.objectContaining({ key: "diagnostics", status: "unavailable", available: false }),
      expect.objectContaining({
        key: "servers",
        status: "complete",
        available: true,
        confidence: "heuristic",
        provenance: [{ source: "runtime", capability: "language-server-status" }],
      }),
    ]);
    expect(assembly.details.provenance).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ source: "semantic" })]),
    );
    expect(markdown).toContain("**LSP**: disabled — Disabled by configuration");
    expect(markdown).toContain("Diagnostics unavailable");
    expect(markdown).toContain("No servers found.");
    expect(markdown).not.toContain("Server status unavailable");
  });

  it("shows route identity, status reason, and aggregate error evidence", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        servers: [
          {
            name: "typescript",
            root: "/repo",
            fileTypes: ["ts"],
            status: "error",
            statusReason: "process-crash-recovery-exhausted",
            ready: false,
          },
        ],
      }),
      "/repo",
    );
    const markdown = renderHealthResult(assembly, "/repo");

    expect(markdown).toContain("**LSP**: ready — workspace routes: 1 error");
    expect(markdown).toContain("**typescript** @ `.`");
    expect(markdown).toContain("process recovery exhausted; try another explicit health refresh");
    expect(assembly.displaySections[0]?.lines[0]).toContain("typescript @ .");
    expect(assembly.displaySections[0]?.lines[0]).toContain(
      "process recovery exhausted; try another explicit health refresh",
    );
  });

  it("does not turn an unavailable runtime into a complete empty server inventory", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        semanticState: { kind: "unavailable", reason: "no LSP session" },
        serverInventoryAvailable: false,
        diagnostics: {
          kind: "unavailable",
          scope: { kind: "tracked-files", filter: null },
          entries: [],
          evidence: cleanEvidence(),
          reason: "no LSP session",
        },
        servers: [],
      }),
    );
    const markdown = renderHealthResult(assembly, "/repo");

    expect(assembly.details.sections).toEqual([
      expect.objectContaining({ key: "diagnostics", status: "unavailable" }),
      expect.objectContaining({ key: "servers", status: "unavailable", available: false }),
    ]);
    expect(markdown).toContain("Server status unavailable");
    expect(markdown).not.toContain("No servers found.");
  });

  it("labels an empty tracked-file snapshot without claiming a clean workspace", () => {
    const assembly = assembleHealthResult(makeHealthData());
    const markdown = renderHealthResult(assembly, "/repo");

    expect(assembly.details.diagnosticObservation).toEqual({
      kind: "completed",
      scope: { kind: "tracked-files", filter: null },
      entries: [],
      evidence: cleanEvidence(),
    });
    expect(markdown).toContain("tracked-file diagnostic snapshot");
    expect(markdown.match(/tracked-file diagnostic snapshot/g)).toHaveLength(1);
    expect(markdown).toContain("No source diagnostics checked (0 tracked files).");
    expect(markdown).toContain(
      "Running servers and source discovery are not diagnostic confirmation.",
    );
    expect(markdown).toContain("`scope` set to that file and `refresh: true`");
    expect(markdown).toContain("run the project's own typecheck or build");
    expect(markdown).toContain("0 requested, 0 confirmed, 0 unconfirmed, 0 failed, 0 removed");
    expect(markdown).not.toMatch(/No errors or warnings/);
  });

  it("names the confirmed file count and scope for a confirmed clean snapshot", () => {
    const markdown = renderHealthResult(
      assembleHealthResult(
        makeHealthData({
          diagnostics: {
            kind: "completed",
            scope: { kind: "tracked-files", filter: "/repo/src" },
            entries: [],
            evidence: {
              requested: 2,
              confirmed: 2,
              unconfirmed: 0,
              failed: 0,
              removed: 0,
              documents: [
                { file: "/repo/src/a.ts", status: "confirmed" },
                { file: "/repo/src/b.ts", status: "confirmed" },
              ],
            },
          },
        }),
      ),
      "/repo",
    );

    expect(markdown).toContain("No errors or warnings in 2 confirmed tracked files under `src`.");
    expect(markdown).toContain("Untracked files were not checked");
    expect(markdown).toContain(
      "reflects the last LSP synchronization; files changed on disk since then are unconfirmed, but effects of outside edits on other files may not be included. Use `refresh: true`",
    );
    expect(markdown).not.toContain("No source diagnostics checked");
  });

  it("keeps the passive-snapshot note out of the last diagnostic list item", () => {
    const markdown = renderHealthResult(
      assembleHealthResult(
        makeHealthData({
          diagnostics: {
            kind: "completed",
            scope: { kind: "tracked-files", filter: null },
            entries: [{ file: "/repo/src/a.ts", errors: 1, warnings: 0 }],
            evidence: fileEvidence("confirmed"),
          },
        }),
      ),
      "/repo",
    );

    expect(markdown).toContain("Untracked files were not checked");
    // Without a blank line, Markdown renders the note as a continuation of the list item.
    expect(markdown).toMatch(
      /\n\nThis tracked-file snapshot reflects the last LSP synchronization/,
    );
  });

  it("omits the passive-snapshot note after a refresh and for exact-file checks", () => {
    const confirmedEvidence = fileEvidence("confirmed");
    const refreshed = renderHealthResult(
      assembleHealthResult(
        makeHealthData({
          diagnostics: {
            kind: "completed",
            scope: { kind: "tracked-files", filter: null },
            entries: [],
            evidence: confirmedEvidence,
          },
          refresh: {
            kind: "completed",
            attemptedAt: 1,
            elapsedMs: 1,
            requestedDiagnosticScope: { kind: "tracked-files", filter: null },
            operationScope: "workspace-runtime",
            attemptedActiveClients: 1,
            restartedClients: 0,
            processCrashRecovery: emptyProcessCrashRecovery(),
            diagnosticEvidence: confirmedEvidence,
            staleAssessment: {
              scope: "workspace",
              suspected: false,
              matchedFileCount: 0,
              warning: null,
            },
          },
        }),
      ),
      "/repo",
    );
    const exactFile = renderHealthResult(
      assembleHealthResult(
        makeHealthData({
          diagnostics: {
            kind: "completed",
            scope: { kind: "file", path: "/repo/src/a.ts" },
            entries: [],
            evidence: confirmedEvidence,
          },
        }),
      ),
      "/repo",
    );

    expect(refreshed).toContain("No errors or warnings in 1 confirmed tracked file.");
    expect(refreshed).not.toContain("last LSP synchronization");
    expect(exactFile).toContain("No errors or warnings in confirmed file `src/a.ts`.");
    expect(exactFile).not.toContain("last LSP synchronization");
  });

  it("keeps removed-file evidence incomplete instead of reporting a clean snapshot", () => {
    const markdown = renderHealthResult(
      assembleHealthResult(
        makeHealthData({
          diagnostics: {
            kind: "completed",
            scope: { kind: "tracked-files", filter: null },
            entries: [],
            evidence: {
              requested: 2,
              confirmed: 1,
              unconfirmed: 0,
              failed: 0,
              removed: 1,
              documents: [
                { file: "/repo/src/a.ts", status: "confirmed" },
                { file: "/repo/src/gone.ts", status: "removed" },
              ],
            },
          },
        }),
      ),
      "/repo",
    );

    expect(markdown).toContain(
      "Diagnostic evidence is incomplete — 1 of 2 requested files confirmed, 1 removed.",
    );
    expect(markdown).toContain("this is not a clean result");
    expect(markdown).not.toContain("No errors or warnings in");
  });

  it("keeps partial evidence visible alongside reported diagnostic messages", () => {
    const markdown = renderHealthResult(
      assembleHealthResult(
        makeHealthData({
          level: "detailed",
          diagnostics: {
            kind: "partial",
            scope: { kind: "tracked-files", filter: null },
            reason: "1 tracked file is unconfirmed",
            evidence: {
              requested: 2,
              confirmed: 1,
              unconfirmed: 1,
              failed: 0,
              removed: 0,
              documents: [
                { file: "/repo/src/a.ts", status: "confirmed" },
                { file: "/repo/src/b.ts", status: "unconfirmed" },
              ],
            },
            entries: [
              {
                file: "/repo/src/a.ts",
                errors: 1,
                warnings: 0,
                messages: [{ line: 3, severity: "error", message: "Type mismatch" }],
              },
            ],
          },
        }),
      ),
      "/repo",
    );

    expect(markdown).toContain("Diagnostics partially collected — 1 tracked file is unconfirmed.");
    expect(markdown).toContain("2 requested, 1 confirmed, 1 unconfirmed");
    expect(markdown).toContain("Partial results:");
    expect(markdown).toContain("L3 error: Type mismatch");
  });

  it("retains snapshot scope, confirmation counts, and warnings in an oversized preview", () => {
    const raw = finishHealthResult(
      {
        kind: "completed",
        data: makeHealthData({
          level: "detailed",
          diagnostics: {
            kind: "partial",
            scope: { kind: "tracked-files", filter: "/repo/src" },
            reason: "Fresh diagnostics were not confirmed",
            evidence: fileEvidence("unconfirmed"),
            entries: [
              {
                file: "/repo/src/a.ts",
                errors: 1,
                warnings: 0,
                messages: [
                  { line: 1, severity: "error", message: "Long diagnostic. ".repeat(2000) },
                ],
              },
            ],
          },
          capabilityWarnings: {
            hasWarnings: true,
            warnings: [{ type: "missing-server", message: "Rust language server missing" }],
          },
        }),
      },
      "/repo",
    );
    const result = boundCodeToolResult(raw.content, raw.details, { toolName: "code_health" });
    const snapshot = result.details?.truncation?.fullOutputPath;
    expect(snapshot).toBeDefined();
    const text = result.content[0].text;
    expect(text.length).toBeLessThanOrEqual(8000);
    expect(text).toContain("Diagnostics: partial; tracked-file snapshot; filter=src");
    expect(text).toContain("not workspace-wide verification");
    expect(text).toContain(
      "Diagnostic coverage: incomplete; requested=1, confirmed=0, unconfirmed=1, failed=0, removed=0",
    );
    expect(text).toContain("Fresh diagnostics were not confirmed");
    expect(text).toContain("Rust language server missing");
    expect(readFileSync(snapshot as string, "utf8")).toBe(raw.content);
  });

  it("keeps zero-evidence guidance in an oversized preview", () => {
    const raw = finishHealthResult(
      {
        kind: "completed",
        data: makeHealthData({
          capabilityWarnings: {
            hasWarnings: true,
            warnings: [{ type: "missing-server", message: "Long warning. ".repeat(2000) }],
          },
        }),
      },
      "/repo",
    );
    const result = boundCodeToolResult(raw.content, raw.details, { toolName: "code_health" });
    const snapshot = result.details?.truncation?.fullOutputPath;
    expect(snapshot).toBeDefined();
    const text = result.content[0].text;
    expect(text).toContain("Diagnostic coverage: none; requested=0");
    expect(text).toContain("No source diagnostics checked; this is not a clean result.");
    expect(text).toContain("run the project's own typecheck or build");
  });

  it("does not duplicate punctuation in a partial diagnostic reason", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        diagnostics: {
          kind: "partial",
          scope: { kind: "file", path: "/repo/src/a.ts" },
          entries: [],
          evidence: fileEvidence("unconfirmed"),
          reason: "Fresh diagnostics were not confirmed.",
        },
      }),
    );

    const markdown = renderHealthResult(assembly, "/repo");

    expect(markdown).toContain(
      "Diagnostics partially collected — Fresh diagnostics were not confirmed.",
    );
    expect(markdown).toContain(
      "Evidence coverage**: 1 requested, 0 confirmed, 1 unconfirmed, 0 failed, 0 removed.",
    );
    expect(markdown).not.toContain("confirmed..");
  });

  it("keeps a failed file diagnostic query unavailable despite semantic readiness", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        diagnostics: {
          kind: "unavailable",
          scope: { kind: "file", path: "/repo/src/a.ts" },
          entries: [],
          evidence: fileEvidence("failed"),
          reason: "file request failed",
        },
      }),
    );
    const markdown = renderHealthResult(assembly, "/repo");

    expect(assembly.details.sections[0]).toMatchObject({ status: "unavailable", available: false });
    expect(markdown).toContain("Diagnostics unavailable — file request failed.");
    expect(markdown).not.toContain("No errors or warnings found for");
  });

  it("describes pending file readiness as warming instead of unavailable", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        semanticState: { kind: "ready" },
        diagnostics: {
          kind: "unavailable",
          scope: { kind: "file", path: "/repo/src/a.ts" },
          entries: [],
          evidence: fileEvidence("unconfirmed"),
          reason: "Fresh diagnostics were not confirmed for the current document synchronization.",
        },
        refresh: {
          kind: "completed",
          attemptedAt: 1,
          elapsedMs: 1,
          requestedDiagnosticScope: { kind: "file", path: "/repo/src/a.ts" },
          operationScope: "file-runtime",
          attemptedActiveClients: 0,
          fileReadiness: "pending",
          restartedClients: 0,
          processCrashRecovery: emptyProcessCrashRecovery(),
          staleAssessment: {
            scope: "file",
            suspected: null,
            matchedFileCount: 0,
            warning: null,
          },
        },
      }),
      "/repo",
    );

    const markdown = renderHealthResult(assembly, "/repo");
    expect(markdown).toContain(
      "File LSP maintenance attempt**: readiness pending — LSP may still be warming; retry shortly; maintenance scope: file runtime.",
    );
    expect(markdown).toContain("Diagnostics pending — LSP may still be warming; retry shortly.");
    expect(markdown).not.toContain("completed no-op");
  });

  it("does not duplicate punctuation in dynamic refresh text", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        refresh: {
          kind: "completed",
          attemptedAt: 1,
          elapsedMs: 1,
          requestedDiagnosticScope: { kind: "tracked-files", filter: null },
          operationScope: "workspace-runtime",
          attemptedActiveClients: 1,
          restartedClients: 0,
          processCrashRecovery: emptyProcessCrashRecovery(),
          diagnosticEvidence: cleanEvidence(),
          staleAssessment: {
            scope: "workspace",
            suspected: true,
            matchedFileCount: 3,
            warning: "Stale diagnostics may remain.",
          },
        },
      }),
    );

    const markdown = renderHealthResult(assembly, "/repo");
    expect(markdown).toContain("Stale diagnostics may remain.");
    expect(markdown).not.toContain("remain..");
  });

  it("shows source discovery limits separately from diagnostic evidence", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        refresh: {
          kind: "completed",
          attemptedAt: 1,
          elapsedMs: 1,
          requestedDiagnosticScope: { kind: "tracked-files", filter: null },
          operationScope: "workspace-runtime",
          attemptedActiveClients: 1,
          restartedClients: 0,
          processCrashRecovery: emptyProcessCrashRecovery(),
          diagnosticEvidence: fileEvidence("confirmed"),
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
          staleAssessment: {
            scope: "workspace",
            suspected: false,
            matchedFileCount: 0,
            warning: null,
          },
        },
      }),
    );

    const markdown = renderHealthResult(assembly, "/repo");

    expect(assembly.details.refresh).toMatchObject({
      sourceTracking: { status: "limited", reason: "file-limit", deferred: 4 },
    });
    expect(markdown).toContain(
      "**Source discovery**: limited (file-limit); 50001 source files observed, 0 discovered, 0 tracked, 0 skipped, 0 unavailable, 4 deferred.",
    );
    expect(markdown.match(/\*\*Source discovery\*\*/g)).toHaveLength(1);
    expect(markdown).toContain("Evidence coverage**: 0 requested, 0 confirmed");
  });

  it("separates process-crash recovery from stale diagnostic restarts", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        refresh: {
          kind: "completed",
          attemptedAt: 1,
          elapsedMs: 1,
          requestedDiagnosticScope: { kind: "tracked-files", filter: null },
          operationScope: "workspace-runtime",
          attemptedActiveClients: 1,
          restartedClients: 0,
          processCrashRecovery: {
            recoveredRoutes: 1,
            skippedRoutes: 0,
            failedRoutes: 0,
            exhaustedRoutes: 0,
            entries: [{ name: "typescript", root: ".", outcome: "recovered" }],
            omittedEntries: 0,
          },
          diagnosticEvidence: cleanEvidence(),
          staleAssessment: {
            scope: "workspace",
            suspected: false,
            matchedFileCount: 0,
            warning: null,
          },
        },
      }),
    );

    const markdown = renderHealthResult(assembly, "/repo");

    expect(markdown).toContain("stale diagnostic restarts: 0 clients");
    expect(markdown).toContain("process-crash recovery: 1 route recovered");
    expect(markdown).toContain("typescript @ .: recovered");
  });

  it("shows a failed process-crash outcome without conflating stale restarts", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        refresh: {
          kind: "failed",
          attemptedAt: 1,
          elapsedMs: 1,
          requestedDiagnosticScope: { kind: "tracked-files", filter: null },
          operationScope: "workspace-runtime",
          attemptedActiveClients: 1,
          restartedClients: 0,
          processCrashRecovery: {
            recoveredRoutes: 0,
            skippedRoutes: 0,
            failedRoutes: 1,
            exhaustedRoutes: 0,
            entries: [
              {
                name: "typescript",
                root: ".",
                outcome: "recovery-failed",
                nextAction: "refresh",
                failureMessage: "replacement failed",
              },
            ],
            omittedEntries: 0,
          },
          reason: "process recovery exhausted",
        },
      }),
    );

    const markdown = renderHealthResult(assembly, "/repo");

    expect(markdown).toContain("stale diagnostic restarts: 0 clients");
    expect(markdown).toContain("process-crash recovery: 0 routes recovered");
    expect(markdown).not.toContain("null");
  });

  it("discloses when file refresh did not assess workspace clustering", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        refresh: {
          kind: "completed",
          attemptedAt: 1,
          elapsedMs: 1,
          requestedDiagnosticScope: { kind: "file", path: "/repo/src/a.ts" },
          operationScope: "file-runtime",
          attemptedActiveClients: 1,
          restartedClients: 0,
          processCrashRecovery: emptyProcessCrashRecovery(),
          staleAssessment: {
            scope: "file",
            suspected: null,
            matchedFileCount: 1,
            warning: null,
          },
        },
      }),
    );

    const markdown = renderHealthResult(assembly, "/repo");
    expect(markdown).toContain("workspace clustering was not assessed");
    expect(markdown).not.toContain("no clustered stale-module pattern is suspected");
  });

  it("projects a completed no-op refresh as an attempted outcome", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        refresh: {
          kind: "completed",
          attemptedAt: 1,
          elapsedMs: 1,
          requestedDiagnosticScope: { kind: "tracked-files", filter: null },
          operationScope: "workspace-runtime",
          attemptedActiveClients: 0,
          restartedClients: 0,
          processCrashRecovery: emptyProcessCrashRecovery(),
          diagnosticEvidence: cleanEvidence(),
          staleAssessment: {
            scope: "workspace",
            suspected: false,
            matchedFileCount: 0,
            warning: null,
          },
        },
      }),
    );
    const markdown = renderHealthResult(assembly, "/repo");

    expect(assembly.details.refresh).toMatchObject({
      kind: "completed",
      attemptedActiveClients: 0,
      restartedClients: 0,
    });
    expect(markdown).toContain("Diagnostic refresh attempt**: completed no-op");
    expect(markdown).not.toContain("**Diagnostic refresh**:");
    expect(markdown).not.toContain("stale diagnostic restarts");
    expect(markdown).not.toContain("recovered");
  });

  it("does not duplicate punctuation in a retained failed refresh reason", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        refresh: {
          kind: "not-requested",
          reason: "Refresh was not requested.",
          lastAttempt: {
            kind: "failed",
            attemptedAt: Date.now(),
            elapsedMs: 1,
            requestedDiagnosticScope: { kind: "file", path: "/repo/src/a.ts" },
            operationScope: "file-runtime",
            reason: "Refresh failed.",
          },
        },
      }),
    );

    const markdown = renderHealthResult(assembly, "/repo");
    expect(markdown).toContain("failed — Refresh failed; maintenance scope: file runtime. Started");
    expect(markdown).not.toContain("failed..");
  });

  it("reports the maintenance scope for a retained file refresh attempt", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        refresh: {
          kind: "not-requested",
          reason: "Refresh was not requested.",
          lastAttempt: {
            kind: "completed",
            attemptedAt: Date.now(),
            elapsedMs: 1,
            requestedDiagnosticScope: { kind: "file", path: "/repo/src/a.ts" },
            operationScope: "file-runtime",
            attemptedActiveClients: 1,
            restartedClients: 0,
            processCrashRecovery: emptyProcessCrashRecovery(),
            staleAssessment: {
              scope: "workspace",
              suspected: false,
              matchedFileCount: 0,
              warning: null,
            },
          },
        },
      }),
    );

    const markdown = renderHealthResult(assembly, "/repo");
    expect(markdown).toContain(
      "**File LSP maintenance**: not requested for this call. Previous attempt completed",
    );
    expect(markdown).toContain("maintenance scope: file runtime");
  });

  it("names retained timing as a refresh attempt rather than diagnostic age", () => {
    const assembly = assembleHealthResult(
      makeHealthData({
        refresh: {
          kind: "not-requested",
          reason: "Refresh was not requested.",
          lastAttempt: {
            kind: "completed",
            attemptedAt: Date.now() - 65_000,
            elapsedMs: 1,
            requestedDiagnosticScope: { kind: "file", path: "/repo/src/a.ts" },
            operationScope: "workspace-runtime",
            attemptedActiveClients: 1,
            restartedClients: 0,
            processCrashRecovery: emptyProcessCrashRecovery(),
            diagnosticEvidence: cleanEvidence(),
            staleAssessment: {
              scope: "workspace",
              suspected: false,
              matchedFileCount: 0,
              warning: null,
            },
          },
        },
      }),
    );
    const markdown = renderHealthResult(assembly, "/repo");

    expect(markdown).toContain(
      "**Diagnostic refresh**: not requested for this call. Previous attempt completed",
    );
    expect(markdown).toContain("started");
    expect(markdown).not.toContain("Diagnostics are");
  });

  it("projects Capability Warnings into structured details and Markdown", () => {
    const capabilityWarnings = {
      hasWarnings: true,
      warnings: [
        {
          type: "missing-server" as const,
          language: "python",
          message: 'Cannot start "python" server — "pyright-langserver" not found on PATH',
        },
      ],
    };
    const data = makeHealthData({ includedSections: ["servers"], capabilityWarnings });
    const assembly = assembleHealthResult(data);
    const markdown = renderHealthResult(assembly, "/repo");

    expect(assembly.details).toHaveProperty("capabilityWarnings", capabilityWarnings);
    expect(markdown).toContain("### Capability Warnings");
    expect(markdown).toContain("pyright-langserver");
  });
});
