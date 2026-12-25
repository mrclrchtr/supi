import { initTheme } from "@earendil-works/pi-coding-agent";
import { createMarkedTheme } from "@mrclrchtr/supi-test-utils";
import { beforeAll, describe, expect, it } from "vitest";
import { renderHealthResult } from "../../../src/tool/code_health/tui.ts";

const theme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as never;

function makeDetails(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    includedSections: ["diagnostics", "servers"],
    sections: [
      {
        key: "diagnostics",
        title: "Diagnostics",
        status: "complete",
        confidence: "semantic",
        provenance: [{ source: "semantic", capability: "LSP" }],
        itemCount: 2,
        available: true,
      },
      {
        key: "servers",
        title: "Servers",
        status: "complete",
        confidence: "semantic",
        provenance: [{ source: "semantic", capability: "LSP" }],
        itemCount: 1,
        available: true,
      },
    ],
    semanticState: { kind: "ready" },
    serverInventoryScope: "workspace",
    diagnosticObservation: {
      kind: "completed",
      scope: { kind: "tracked-files", filter: null },
      entries: [],
      evidence: {
        requested: 0,
        confirmed: 0,
        unconfirmed: 0,
        failed: 0,
        removed: 0,
        documents: [],
      },
    },
    refresh: {
      kind: "not-requested",
      reason: "Refresh was not requested.",
      lastAttempt: null,
    },
    structuralAvailable: true,
    structuralStatus: "ready",
    capabilityWarnings: null,
    diagnosticFileCount: 2,
    serverCount: 1,
    serverRouteStatusCounts: { recovering: 0, error: 0, unavailable: 0 },
    ...overrides,
  };
}

function render(
  data: Record<string, unknown>,
  expanded = false,
  content = "## Code Health",
): string {
  const component = renderHealthResult(
    {
      content: [{ type: "text", text: content }],
      details: { type: "health", data },
    },
    { expanded, isPartial: false },
    theme,
    undefined,
  );
  return component.render(120).join("\n");
}

beforeAll(() => initTheme("dark"));

describe("code_health TUI projection", () => {
  it("renders refresh status from structured health details", () => {
    const details = makeDetails({
      refresh: {
        kind: "completed",
        attemptedAt: 1,
        requestedDiagnosticScope: { kind: "tracked-files", filter: null },
        operationScope: "workspace-runtime",
        attemptedActiveClients: 0,
        restartedClients: 0,
        diagnosticEvidence: {
          requested: 0,
          confirmed: 0,
          unconfirmed: 0,
          failed: 0,
          removed: 0,
          documents: [],
        },
        staleAssessment: {
          scope: "workspace",
          suspected: false,
          matchedFileCount: 0,
          warning: null,
        },
      },
    });

    expect(render(details, true)).toContain("refresh attempt completed no-op");
    expect(render(details, true)).toContain("maintenance scope: workspace runtime");
    expect(render(details, true)).not.toContain("stale diagnostic restarts");
  });

  it("shows the initial inventory warning even without a refresh attempt", () => {
    const details = makeDetails();
    const observation = details.diagnosticObservation as Record<string, unknown>;
    observation.initialInventoryUnavailable = true;
    for (const expanded of [false, true]) {
      const rendered = render(details, expanded).replace(/\s+/g, " ");
      expect(rendered).toContain("files added early in the session may be missed");
      expect(rendered).toContain("Check changed files individually");
    }
  });

  it("renders source discovery status separately from diagnostic refresh status", () => {
    const details = makeDetails({
      refresh: {
        kind: "completed",
        attemptedAt: 1,
        requestedDiagnosticScope: { kind: "tracked-files", filter: null },
        operationScope: "workspace-runtime",
        attemptedActiveClients: 1,
        restartedClients: 0,
        diagnosticEvidence: {
          requested: 1,
          confirmed: 1,
          unconfirmed: 0,
          failed: 0,
          removed: 0,
          documents: [],
        },
        sourceTracking: {
          status: "limited",
          reason: "filesystem-error",
          observedFileCount: 10,
          discovered: ["excluded.js"],
          tracked: [],
          skipped: ["excluded.js"],
          unavailable: [],
          deferred: 2,
        },
        staleAssessment: {
          scope: "workspace",
          suspected: false,
          matchedFileCount: 0,
          warning: null,
        },
      },
    });

    expect(render(details, true)).toContain("Source discovery: limited");
    expect(render(details, true)).toContain("1 skipped");
    expect(render(details, true)).toContain("filesystem-error");
    expect(render(details, true)).not.toContain("unsupported");
    expect(render(details, true).match(/source discovery/gi)).toHaveLength(1);
    expect(render(details)).toContain("source discovery limited");
    expect(render(details)).toContain("1 skipped");
    expect(render(details)).toContain("filesystem-error");
    expect(render(details)).not.toContain("unsupported");
    expect(render(details).match(/source discovery/gi)).toHaveLength(1);
  });

  it("labels pending file readiness as warming in compact and expanded views", () => {
    const details = makeDetails({
      semanticState: { kind: "ready" },
      sections: [
        {
          key: "diagnostics",
          title: "Diagnostics",
          status: "unavailable",
          confidence: "unavailable",
          provenance: [],
          itemCount: 0,
          available: false,
        },
        {
          key: "servers",
          title: "Servers",
          status: "complete",
          confidence: "semantic",
          provenance: [{ source: "semantic", capability: "LSP" }],
          itemCount: 1,
          available: true,
        },
      ],
      diagnosticObservation: {
        kind: "unavailable",
        scope: { kind: "file", path: "/repo/src/a.ts" },
        entries: [],
        evidence: {
          requested: 1,
          confirmed: 0,
          unconfirmed: 1,
          failed: 0,
          removed: 0,
          documents: [{ file: "/repo/src/a.ts", status: "unconfirmed" }],
        },
        reason: "Fresh diagnostics were not confirmed.",
      },
      refresh: {
        kind: "completed",
        operationScope: "file-runtime",
        attemptedActiveClients: 0,
        fileReadiness: "pending",
        restartedClients: 0,
      },
    });

    const compact = render(details).replace(/\s+/g, " ");
    expect(compact).toContain("diag pending");
    expect(compact).toContain("LSP may still be warming; retry shortly");

    const expanded = render(details, true).replace(/\s+/g, " ");
    expect(expanded).toContain("file maintenance attempt waiting");
    expect(expanded).toContain("Diagnostics pending — LSP may still be warming; retry shortly");
    expect(expanded).toContain("evidence scope: live file diagnostic request for /repo/src/a.ts");
    expect(expanded).not.toContain("Diagnostics unavailable");

    const retained = render(
      {
        ...details,
        semanticState: { kind: "pending", reason: "LSP is still starting" },
        refresh: {
          kind: "not-requested",
          lastAttempt: {
            kind: "completed",
            operationScope: "file-runtime",
            fileReadiness: "pending",
            attemptedActiveClients: 0,
            restartedClients: 0,
          },
        },
      },
      true,
    ).replace(/\s+/g, " ");
    expect(retained).toContain("last file maintenance attempt waiting");
  });

  it("does not add stale restart text to a retained no-op attempt", () => {
    const details = makeDetails({
      refresh: {
        kind: "not-requested",
        reason: "Refresh was not requested.",
        lastAttempt: {
          kind: "completed",
          attemptedActiveClients: 0,
          restartedClients: 0,
          operationScope: "workspace-runtime",
          processCrashRecovery: {
            recoveredRoutes: 0,
            skippedRoutes: 0,
            failedRoutes: 0,
            exhaustedRoutes: 0,
            entries: [],
            omittedEntries: 0,
          },
          diagnosticEvidence: {
            requested: 0,
            confirmed: 0,
            unconfirmed: 0,
            failed: 0,
            removed: 0,
            documents: [],
          },
        },
      },
    });

    expect(render(details)).not.toContain("stale diagnostic restarts");
  });

  it("renders process-crash recovery separately from stale restarts", () => {
    const details = makeDetails({
      refresh: {
        kind: "completed",
        attemptedAt: 1,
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
        diagnosticEvidence: {
          requested: 0,
          confirmed: 0,
          unconfirmed: 0,
          failed: 0,
          removed: 0,
          documents: [],
        },
        staleAssessment: {
          scope: "workspace",
          suspected: false,
          matchedFileCount: 0,
          warning: null,
        },
      },
    });

    const expanded = render(details, true);
    expect(expanded).toContain("stale diagnostic restarts: 0");
    expect(expanded).toContain("clients restarted");
    expect(expanded).toContain("process-crash recovery: 1 route recovered");
    expect(expanded.replace(/\s+/g, " ")).toContain("typescript @ .: recovered");

    const compact = render(details);
    expect(compact).toContain("process-crash recovery: 1 route recovered");
    expect(compact).not.toContain("typescript @ .: recovered");
  });

  it("shows all process-crash counts in compact view and route details when expanded", () => {
    const details = makeDetails({
      refresh: {
        kind: "completed",
        attemptedActiveClients: 1,
        restartedClients: 0,
        operationScope: "workspace-runtime",
        processCrashRecovery: {
          recoveredRoutes: 1,
          skippedRoutes: 1,
          failedRoutes: 1,
          exhaustedRoutes: 1,
          entries: [
            {
              name: "failed",
              root: "a",
              outcome: "recovery-failed",
              nextAction: "refresh",
              failureMessage: "startup failed",
            },
            {
              name: "exhausted",
              root: "b",
              outcome: "recovery-exhausted",
              nextAction: "refresh",
            },
            {
              name: "skipped",
              root: "c",
              outcome: "skipped-no-retained-file",
              nextAction: "use-exact-file",
            },
            { name: "recovered", root: "d", outcome: "recovered" },
          ],
          omittedEntries: 0,
        },
      },
    });

    const compact = render(details).replace(/\s+/g, " ");
    expect(compact).toContain("1 route recovered (1 skipped, 1 failed, 1 exhausted)");
    expect(compact).not.toContain("failed @ a");

    const expanded = render(details, true).replace(/\s+/g, " ");
    expect(expanded).toContain("failed @ a: recovery failed; next: refresh; startup failed");
    expect(expanded).toContain("exhausted @ b: recovery exhausted; next: refresh");
    expect(expanded).toContain("skipped @ c: skipped no retained file; next: use exact file");
  });

  it("renders diagnostic coverage in the compact view", () => {
    expect(render(makeDetails())).toContain("req 0 · conf 0 · unconf 0 · failed 0 · removed 0");
  });

  it("renders typed workspace route counts without changing ready state", () => {
    const details = makeDetails({
      serverRouteStatusCounts: { recovering: 1, error: 2, unavailable: 1 },
    });

    const compact = render(details).replace(/\s+/g, " ");
    expect(compact).toContain("lsp ready workspace routes: 1 recovering");
    expect(compact).toContain("errors, 1 unavailable");
    const expanded = render(details, true);
    expect(expanded).toContain("LSP: ready — workspace routes: 1 recovering");
    expect(expanded).toContain("errors, 1 unavailable");
  });

  it("renders exact partial diagnostic coverage in the expanded view", () => {
    const details = makeDetails({
      sections: [
        {
          key: "diagnostics",
          title: "Diagnostics",
          status: "partial",
          confidence: "semantic",
          provenance: [{ source: "semantic", capability: "LSP" }],
          itemCount: 0,
          available: true,
        },
      ],
      diagnosticObservation: {
        kind: "partial",
        scope: { kind: "tracked-files", filter: null },
        entries: [],
        evidence: {
          requested: 3,
          confirmed: 1,
          unconfirmed: 1,
          failed: 1,
          removed: 0,
          documents: [
            { file: "src/a.ts", status: "confirmed" },
            { file: "src/b.ts", status: "unconfirmed" },
            { file: "src/c.ts", status: "failed" },
          ],
        },
        reason: "Diagnostic evidence is partial.",
      },
      diagnosticCoverage: "incomplete",
    });

    expect(render(details, true)).toContain(
      "Tracked-file diagnostics partial (3 requested, 1 confirmed, 1 unconfirmed, 1 failed, 0 removed)",
    );
    expect(render(details, true).replace(/\s+/g, " ")).toContain(
      "evidence scope: tracked-file diagnostic snapshot",
    );
  });

  it("does not render zero diagnostic evidence as a clean result", () => {
    const details = makeDetails({
      sections: [
        {
          key: "diagnostics",
          title: "Diagnostics",
          status: "complete",
          confidence: "semantic",
          provenance: [{ source: "semantic", capability: "LSP" }],
          itemCount: 0,
          available: true,
        },
      ],
      diagnosticCoverage: "none",
    });

    const output = render(details, true);
    expect(output).toContain("No source diagnostics checked (0 tracked files)");
    expect(output).not.toContain("No reported issues");
    const compact = render(details, false);
    expect(compact).toContain("diag none checked (0 tracked files)");
    expect(compact).not.toContain("diag 0");
  });

  it("marks completed but incomplete evidence in the compact view", () => {
    const details = makeDetails({
      sections: [
        {
          key: "diagnostics",
          title: "Diagnostics",
          status: "complete",
          confidence: "semantic",
          provenance: [{ source: "semantic", capability: "LSP" }],
          itemCount: 0,
          available: true,
        },
      ],
      diagnosticObservation: {
        kind: "completed",
        scope: { kind: "tracked-files", filter: null },
        entries: [],
        evidence: {
          requested: 2,
          confirmed: 1,
          unconfirmed: 0,
          failed: 0,
          removed: 1,
          documents: [],
        },
      },
      diagnosticCoverage: "incomplete",
    });

    expect(render(details, false)).toContain("diag incomplete (tracked-file evidence req 2");
  });

  it("renders the previous refresh attempt in the compact view", () => {
    const details = makeDetails({
      refresh: {
        kind: "not-requested",
        reason: "Refresh was not requested.",
        lastAttempt: {
          kind: "failed",
          reason: "server stopped",
          diagnosticEvidence: {
            requested: 2,
            confirmed: 0,
            unconfirmed: 1,
            failed: 1,
            removed: 0,
          },
        },
      },
    });

    const compact = render(details).replace(/\s+/g, " ");
    expect(compact).toContain("last refresh attempt failed");
    expect(compact).toMatch(/req 2\s*·\s*conf 0\s*·\s*unconf 1\s*·\s*failed 1\s*·\s*removed 0/);
  });

  it("renders Capability Warnings from structured health details", () => {
    const details = makeDetails({
      capabilityWarnings: {
        hasWarnings: true,
        warnings: [
          {
            type: "missing-server",
            language: "python",
            message: "pyright-langserver not found on PATH",
          },
        ],
      },
    });

    expect(render(details).replace(/\s+/g, " ")).toContain("1 capability warning");
    const expanded = render(details, true);
    expect(expanded).toContain("Capability Warnings");
    expect(expanded).toContain("pyright-langserver not found on PATH");
  });

  describe("diagnostic tone", () => {
    const marked = createMarkedTheme();
    /** Marks add width; render wide so tone tokens are not split across wrapped lines. */
    const renderMarked = (data: Record<string, unknown>, expanded: boolean) =>
      renderHealthResult(
        { content: [{ type: "text", text: "## Code Health" }], details: { type: "health", data } },
        { expanded, isPartial: false },
        marked as never,
        undefined,
      )
        .render(1000)
        .join("\n");
    /** The compact line joins segments with a dim dot; diagnostics come first. */
    const compactDiagnostics = (data: Record<string, unknown>) =>
      renderMarked(data, false).split(" [dim]·[/dim] ")[0] ?? "";
    /** The expanded diagnostic summary is the line naming diagnostics or issues. */
    const expandedDiagnostics = (data: Record<string, unknown>) =>
      renderMarked(data, true)
        .split("\n")
        .filter((line) => /diagnostic|issues/i.test(line) && !line.includes("Diagnostics:"))
        .join("\n");
    const emptyDiagnostics = (coverage: string, evidence: Record<string, number>) =>
      makeDetails({
        sections: [
          {
            key: "diagnostics",
            title: "Diagnostics",
            status: "complete",
            confidence: "semantic",
            provenance: [{ source: "semantic", capability: "LSP" }],
            itemCount: 0,
            available: true,
          },
        ],
        diagnosticObservation: {
          kind: "completed",
          scope: { kind: "tracked-files", filter: null },
          entries: [],
          evidence: { unconfirmed: 0, failed: 0, removed: 0, documents: [], ...evidence },
        },
        diagnosticCoverage: coverage,
      });

    it("renders confirmed clean coverage in success tone", () => {
      const details = emptyDiagnostics("confirmed", { requested: 2, confirmed: 2 });

      expect(compactDiagnostics(details)).toContain("[dim]diag[/dim] [success][bold]0[/bold]");
      expect(expandedDiagnostics(details)).toContain("[success]No reported issues");
    });

    it("never renders zero coverage in success tone", () => {
      const details = emptyDiagnostics("none", { requested: 0, confirmed: 0 });

      const compact = compactDiagnostics(details);
      expect(compact).toContain("[muted]none checked (0 tracked files)[/muted]");
      expect(compact).not.toContain("[success]");
      const expanded = expandedDiagnostics(details);
      expect(expanded).toContain("[dim]No source diagnostics checked");
      expect(expanded).not.toContain("[success]");
    });

    it("renders incomplete coverage in warning tone, not success", () => {
      const details = emptyDiagnostics("incomplete", { requested: 2, confirmed: 1, removed: 1 });

      const compact = compactDiagnostics(details);
      expect(compact).toMatch(/\[warning\]incomplete\[\/warning\]/);
      expect(compact).not.toContain("[success]");
      const expanded = expandedDiagnostics(details);
      expect(expanded).toContain("[warning]Diagnostic evidence incomplete");
      expect(expanded).not.toContain("[success]");
    });

    it("renders the server count without an empty styled suffix", () => {
      const compact = renderMarked(makeDetails(), false);

      expect(compact).toContain("[dim]servers[/dim] [success][bold]1[/bold][/success] [dim]·");
    });
  });
});
