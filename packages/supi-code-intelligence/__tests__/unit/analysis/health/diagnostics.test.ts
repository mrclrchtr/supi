import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  TENTATIVE_PUSH_UNAVAILABLE_REASON,
  type WorkspaceLspRuntime,
} from "@mrclrchtr/supi-lsp/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  collectDiagnostics,
  diagnosticScope,
} from "../../../../src/analysis/health/diagnostics.ts";
import { classifyDiagnosticCoverage } from "../../../../src/diagnostics/coverage.ts";
import { createWorkspaceLspRuntimeFake } from "../../../helpers/workspace-runtime-fake.ts";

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

beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), "health-diagnostics-"));
  mkdirSync(path.join(cwd, "src"));
  writeFileSync(path.join(cwd, "src", "a.ts"), "export {};\n");
});

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

function service(overrides: Record<string, unknown>): WorkspaceLspRuntime {
  return createWorkspaceLspRuntimeFake({
    peekRemovedTrackedFiles: () => [],
    acknowledgeRemovedTrackedFiles: () => {},
    fileDiagnostics: async () => ({ kind: "completed", data: [] }),
    getWorkspaceDiagnosticSummary: () => ({
      entries: [],
      current: true,
      evidence: emptyEvidence(),
    }),
    getOutstandingDiagnostics: () => ({
      entries: [],
      current: true,
      evidence: emptyEvidence(),
    }),
    ...overrides,
  });
}

describe("code_health diagnostic observations", () => {
  it("keeps a completed-empty file request distinct from unavailable collection", async () => {
    const file = path.join(cwd, "src", "a.ts");
    const observation = await collectDiagnostics({
      service: service({}),
      included: ["diagnostics"],
      scope: diagnosticScope(file),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toEqual({
      kind: "completed",
      scope: { kind: "file", path: file },
      entries: [],
      evidence: {
        requested: 1,
        confirmed: 1,
        unconfirmed: 0,
        failed: 0,
        removed: 0,
        documents: [{ file, status: "confirmed" }],
      },
      scopeStatus: expect.objectContaining({
        status: "no-config",
        basis: null,
        configPath: null,
      }),
    });
  });

  it("reports failed evidence for an unavailable explicit file", async () => {
    const file = path.join(cwd, "src", "a.ts");
    const observation = await collectDiagnostics({
      service: null,
      included: ["diagnostics"],
      scope: diagnosticScope(file),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toMatchObject({
      kind: "unavailable",
      evidence: {
        requested: 1,
        confirmed: 0,
        unconfirmed: 0,
        failed: 1,
        removed: 0,
      },
    });
  });

  it("preserves partial file diagnostics and their reason", async () => {
    const file = path.join(cwd, "src", "a.ts");
    const observation = await collectDiagnostics({
      service: service({
        fileDiagnostics: async () => ({
          kind: "partial",
          data: [{ severity: 1 }],
          reason: "one provider failed",
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(file),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toEqual({
      kind: "partial",
      scope: { kind: "file", path: file },
      entries: [{ file, errors: 1, warnings: 0 }],
      evidence: {
        requested: 1,
        confirmed: 0,
        unconfirmed: 1,
        failed: 0,
        removed: 0,
        documents: [{ file, status: "unconfirmed" }],
      },
      reason: "one provider failed",
      scopeStatus: expect.objectContaining({
        status: "no-config",
        basis: null,
        configPath: null,
      }),
    });
  });

  it("keeps an observed push error visible as unconfirmed detailed evidence", async () => {
    const file = path.join(cwd, "src", "a.ts");
    const observation = await collectDiagnostics({
      service: service({
        fileDiagnostics: async () => ({
          kind: "partial",
          data: [
            {
              severity: 1,
              message: "Observed error",
              source: "example-server",
              range: {
                start: { line: 0, character: 2 },
                end: { line: 0, character: 5 },
              },
            },
          ],
          reason: TENTATIVE_PUSH_UNAVAILABLE_REASON,
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(file),
      cwd,
      unavailableReason: "not ready",
      detailed: true,
    });

    expect(observation).toMatchObject({
      kind: "partial",
      entries: [
        {
          file,
          errors: 1,
          warnings: 0,
          messages: [{ line: 1, severity: "error", message: "Observed error" }],
        },
      ],
      evidence: {
        requested: 1,
        confirmed: 0,
        unconfirmed: 1,
        failed: 0,
        removed: 0,
      },
      reason: expect.stringContaining("ambient push diagnostics"),
    });
  });

  it("maps tentative push unavailability to unconfirmed file evidence", async () => {
    const file = path.join(cwd, "src", "a.ts");
    const observation = await collectDiagnostics({
      service: service({
        fileDiagnostics: async () => ({
          kind: "unavailable",
          reason: TENTATIVE_PUSH_UNAVAILABLE_REASON,
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(file),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toMatchObject({
      kind: "unavailable",
      entries: [],
      evidence: {
        requested: 1,
        confirmed: 0,
        unconfirmed: 1,
        failed: 0,
        removed: 0,
        documents: [{ file, status: "unconfirmed" }],
      },
      reason: expect.stringContaining("ambient push diagnostics"),
    });
  });

  it("keeps an unavailable file request from becoming an empty absence claim", async () => {
    const file = path.join(cwd, "src", "a.ts");
    const observation = await collectDiagnostics({
      service: service({
        fileDiagnostics: async () => ({ kind: "unavailable", reason: "route failed" }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(file),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toEqual({
      kind: "unavailable",
      scope: { kind: "file", path: file },
      entries: [],
      evidence: {
        requested: 1,
        confirmed: 0,
        unconfirmed: 0,
        failed: 1,
        removed: 0,
        documents: [{ file, status: "failed" }],
      },
      reason: "route failed",
      scopeStatus: expect.objectContaining({
        status: "no-config",
        basis: null,
        configPath: null,
      }),
    });
  });

  it("does not attach an unrelated tsconfig decision to another language", async () => {
    writeFileSync(path.join(cwd, "tsconfig.json"), '{"include":["src/**/*.ts"]}');
    const pythonFile = path.join(cwd, "src", "probe.py");
    writeFileSync(pythonFile, "pass\n");

    const observation = await collectDiagnostics({
      service: service({
        fileDiagnostics: async () => ({
          kind: "completed",
          data: [
            {
              message: "Python diagnostic",
              severity: 1,
              range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
            },
          ],
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(pythonFile),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toMatchObject({
      kind: "completed",
      entries: [{ file: pythonFile, errors: 1, warnings: 0 }],
    });
    expect(observation).not.toHaveProperty("scopeStatus");
  });

  it("attaches the tsconfig scope decision for a post-parse file in a configured project", async () => {
    writeFileSync(path.join(cwd, "tsconfig.json"), '{"include":["src/**/*.ts"]}');
    writeFileSync(path.join(cwd, "src", "existing.ts"), "export {};\n");
    const existing = path.join(cwd, "src", "existing.ts");
    // Prime the cached parse before the post-parse file exists.
    await collectDiagnostics({
      service: service({}),
      included: ["diagnostics"],
      scope: diagnosticScope(existing),
      cwd,
      unavailableReason: "not ready",
    });
    const late = path.join(cwd, "src", "late.ts");
    writeFileSync(late, "export const late: number = 'x';\n");

    const observation = await collectDiagnostics({
      service: service({}),
      included: ["diagnostics"],
      scope: diagnosticScope(late),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toMatchObject({
      kind: "completed",
      scopeStatus: {
        status: "included",
        basis: "include-pattern",
        configPath: path.join(cwd, "tsconfig.json"),
      },
    });
  });

  it("labels directory evidence as a filtered tracked-file snapshot", async () => {
    const src = path.join(cwd, "src");
    const observation = await collectDiagnostics({
      service: service({
        getWorkspaceDiagnosticSummary: () => ({
          current: false,
          entries: [
            { file: "src/a.ts", errors: 1, warnings: 0 },
            { file: "outside.ts", errors: 1, warnings: 0 },
          ],
          evidence: {
            requested: 2,
            confirmed: 1,
            unconfirmed: 1,
            failed: 0,
            removed: 0,
            documents: [
              { file: "src/a.ts", status: "confirmed" },
              { file: "outside.ts", status: "unconfirmed" },
            ],
          },
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(src),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toEqual({
      kind: "completed",
      scope: { kind: "tracked-files", filter: src },
      entries: [{ file: path.join(cwd, "src", "a.ts"), errors: 1, warnings: 0 }],
      evidence: {
        requested: 1,
        confirmed: 1,
        unconfirmed: 0,
        failed: 0,
        removed: 0,
        documents: [{ file: "src/a.ts", status: "confirmed" }],
      },
    });
  });

  it("keeps cached diagnostics without document evidence partial", async () => {
    const observation = await collectDiagnostics({
      service: service({
        getWorkspaceDiagnosticSummary: () => ({
          current: false,
          entries: [{ file: "src/a.ts", errors: 1, warnings: 0 }],
          evidence: {
            requested: 0,
            confirmed: 0,
            unconfirmed: 0,
            failed: 0,
            removed: 0,
            documents: [],
          },
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(null),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toMatchObject({
      kind: "partial",
      entries: [{ file: path.join(cwd, "src", "a.ts"), errors: 1, warnings: 0 }],
      evidence: { requested: 1, confirmed: 0, unconfirmed: 1 },
    });
  });

  it("reports exact mixed document coverage without widening a directory scope", async () => {
    const src = path.join(cwd, "src");
    const outside = path.join(cwd, "outside.ts");
    const observation = await collectDiagnostics({
      service: service({
        getWorkspaceDiagnosticSummary: () => ({
          current: false,
          entries: [{ file: "src/a.ts", errors: 1, warnings: 0 }],
          evidence: {
            requested: 3,
            confirmed: 1,
            unconfirmed: 1,
            failed: 1,
            removed: 0,
            documents: [
              { file: "src/a.ts", status: "confirmed" },
              { file: "src/b.ts", status: "unconfirmed" },
              { file: "outside.ts", status: "failed" },
            ],
          },
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(src),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toMatchObject({
      kind: "partial",
      scope: { kind: "tracked-files", filter: src },
      evidence: {
        requested: 2,
        confirmed: 1,
        unconfirmed: 1,
        failed: 0,
        removed: 0,
      },
      reason:
        "Diagnostic evidence is partial: 2 requested, 1 confirmed, 1 unconfirmed, 0 failed, 0 removed. Unconfirmed documents have no request-based confirmation.",
    });
    expect(JSON.stringify(observation)).not.toContain(outside);
  });

  it("does not call an empty stale snapshot clean", async () => {
    const observation = await collectDiagnostics({
      service: service({
        getWorkspaceDiagnosticSummary: () => ({
          entries: [],
          current: false,
          evidence: emptyEvidence(),
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(null),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toMatchObject({
      kind: "partial",
      evidence: emptyEvidence(),
      reason: expect.stringMatching(/no document-level diagnostic evidence/i),
    });
  });

  it("does not call a filtered stale snapshot clean without scoped evidence", async () => {
    const src = path.join(cwd, "src");
    const observation = await collectDiagnostics({
      service: service({
        getWorkspaceDiagnosticSummary: () => ({
          entries: [],
          current: false,
          evidence: emptyEvidence(),
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(src),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toMatchObject({
      kind: "partial",
      evidence: emptyEvidence(),
      reason: expect.stringMatching(/no document-level diagnostic evidence/i),
    });
  });

  it("reports removed-only evidence as partial so kind and coverage agree", async () => {
    const removedEvidence = {
      requested: 1,
      confirmed: 0,
      unconfirmed: 0,
      failed: 0,
      removed: 1,
      documents: [{ file: "src/deleted.ts", status: "removed" as const }],
    };
    const observation = await collectDiagnostics({
      service: service({}),
      included: ["diagnostics"],
      scope: diagnosticScope(null),
      cwd,
      unavailableReason: "not ready",
      refreshEvidence: removedEvidence,
    });

    expect(observation).toMatchObject({
      kind: "partial",
      scope: { kind: "tracked-files", filter: null },
      entries: [],
      evidence: removedEvidence,
      reason: expect.stringContaining("Removed since last tracked: `src/deleted.ts`"),
    });
    if (observation.kind === "not-requested") throw new Error("expected a collected observation");
    expect(classifyDiagnosticCoverage(observation)).toBe("incomplete");
  });

  it("reports disk-changed documents as partial and keeps the reason and stale entries", async () => {
    const evidence = {
      requested: 2,
      confirmed: 1,
      unconfirmed: 1,
      failed: 0,
      removed: 0,
      documents: [
        { file: "src/a.ts", status: "confirmed" as const },
        { file: "src/b.ts", status: "unconfirmed" as const, reason: "disk-changed" as const },
      ],
    };
    const observation = await collectDiagnostics({
      service: service({
        getWorkspaceDiagnosticSummary: () => ({
          entries: [{ file: "src/b.ts", errors: 1, warnings: 0 }],
          current: false,
          evidence,
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(null),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toMatchObject({
      kind: "partial",
      entries: [{ file: path.join(cwd, "src/b.ts"), errors: 1 }],
      evidence: { documents: expect.arrayContaining([evidence.documents[1]]) },
      reason: expect.stringContaining("Changed on disk after their last diagnosis: `src/b.ts`"),
    });
    if (observation.kind === "not-requested") throw new Error("expected a collected observation");
    expect(classifyDiagnosticCoverage(observation)).toBe("incomplete");
  });

  it("adds removed refresh documents to a final report that already pruned them", async () => {
    const reportEvidence = {
      requested: 1,
      confirmed: 1,
      unconfirmed: 0,
      failed: 0,
      removed: 0,
      documents: [{ file: "src/a.ts", status: "confirmed" as const }],
    };
    const refreshEvidence = {
      requested: 3,
      confirmed: 1,
      unconfirmed: 0,
      failed: 0,
      removed: 2,
      documents: [
        { file: "src/a.ts", status: "confirmed" as const },
        { file: "src/deleted.ts", status: "removed" as const },
        { file: "other/deleted.ts", status: "removed" as const },
      ],
    };
    const observation = await collectDiagnostics({
      service: service({}),
      included: ["diagnostics"],
      scope: diagnosticScope(path.join(cwd, "src")),
      cwd,
      unavailableReason: "not ready",
      refreshEvidence,
      refreshReport: {
        summary: { entries: [], current: true, evidence: reportEvidence },
        outstanding: { entries: [], current: true, evidence: reportEvidence },
      },
    });

    // The out-of-scope removal is filtered; the in-scope one blocks a clean claim.
    expect(observation).toMatchObject({
      kind: "partial",
      evidence: {
        requested: 2,
        confirmed: 1,
        removed: 1,
        documents: [
          { file: "src/a.ts", status: "confirmed" },
          { file: "src/deleted.ts", status: "removed" },
        ],
      },
      reason: expect.stringContaining("Removed since last tracked: `src/deleted.ts`"),
    });
    if (observation.kind === "not-requested") throw new Error("expected a collected observation");
    expect(classifyDiagnosticCoverage(observation)).toBe("incomplete");
  });

  it("never pairs a completed observation with incomplete coverage", async () => {
    const statuses = ["confirmed", "unconfirmed", "failed", "removed"] as const;
    for (const second of statuses) {
      const documents = [
        { file: "src/a.ts", status: "confirmed" as const },
        { file: "src/b.ts", status: second },
      ];
      const evidence = {
        requested: 2,
        confirmed: 0,
        unconfirmed: 0,
        failed: 0,
        removed: 0,
        documents,
      };
      for (const document of documents) evidence[document.status]++;
      const observation = await collectDiagnostics({
        service: service({}),
        included: ["diagnostics"],
        scope: diagnosticScope(null),
        cwd,
        unavailableReason: "not ready",
        refreshEvidence: evidence,
      });
      if (observation.kind === "not-requested") throw new Error("expected a collected observation");
      const coverage = classifyDiagnosticCoverage(observation);
      expect({ second, kind: observation.kind, coverage }).toEqual({
        second,
        kind: second === "confirmed" ? "completed" : "partial",
        coverage: second === "confirmed" ? "confirmed" : "incomplete",
      });
    }
  });

  it("shows tentative push errors as partial health evidence", async () => {
    // A first push publication is tentative. The snapshot exposes
    // its errors with unconfirmed evidence and does not claim a clean result.
    const observation = await collectDiagnostics({
      service: service({
        getWorkspaceDiagnosticSummary: () => ({
          current: false,
          entries: [{ file: "src/a.ts", errors: 1, warnings: 0 }],
          evidence: {
            requested: 1,
            confirmed: 0,
            unconfirmed: 1,
            failed: 0,
            removed: 0,
            documents: [{ file: "src/a.ts", status: "unconfirmed" }],
          },
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(null),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toEqual({
      kind: "partial",
      scope: { kind: "tracked-files", filter: null },
      entries: [{ file: path.join(cwd, "src", "a.ts"), errors: 1, warnings: 0 }],
      evidence: {
        requested: 1,
        confirmed: 0,
        unconfirmed: 1,
        failed: 0,
        removed: 0,
        documents: [{ file: "src/a.ts", status: "unconfirmed" }],
      },
      reason:
        "Diagnostic evidence is partial: 1 requested, 0 confirmed, 1 unconfirmed, 0 failed, 0 removed. Unconfirmed documents have no request-based confirmation.",
    });
  });

  it("marks an invalidated empty tracked-file snapshot as partial", async () => {
    const observation = await collectDiagnostics({
      service: service({
        getWorkspaceDiagnosticSummary: () => ({
          entries: [],
          current: false,
          evidence: {
            requested: 1,
            confirmed: 0,
            unconfirmed: 1,
            failed: 0,
            removed: 0,
            documents: [{ file: "src/a.ts", status: "unconfirmed" }],
          },
        }),
      }),
      included: ["diagnostics"],
      scope: diagnosticScope(null),
      cwd,
      unavailableReason: "not ready",
    });

    expect(observation).toEqual({
      kind: "partial",
      scope: { kind: "tracked-files", filter: null },
      entries: [],
      evidence: {
        requested: 1,
        confirmed: 0,
        unconfirmed: 1,
        failed: 0,
        removed: 0,
        documents: [{ file: "src/a.ts", status: "unconfirmed" }],
      },
      reason:
        "Diagnostic evidence is partial: 1 requested, 0 confirmed, 1 unconfirmed, 0 failed, 0 removed. Unconfirmed documents have no request-based confirmation.",
    });
    if (observation.kind === "partial") expect(observation.reason).not.toContain("ambient");
  });
});
