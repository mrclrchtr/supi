// biome-ignore-all lint/security/noSecrets: the strings are method names in error messages.
import type { WorkspaceLspRuntime } from "../../src/session/workspace-lsp-runtime.ts";

function unstubbed(name: string): () => never {
  return () => {
    throw new Error(`Unstubbed runtime.${name}() in a test; pass it as an override.`);
  };
}

/**
 * Complete workspace LSP runtime double. Queries throw until a test overrides
 * them; notifications are inert. Every runtime member is listed here, so a new
 * one is a compile error in this file instead of a runtime failure across test
 * files. `packages/supi-code-intelligence/__tests__/helpers/workspace-runtime-fake.ts` holds the same double for that package; keep both in step.
 */
export function createWorkspaceLspRuntimeFake(
  overrides: Partial<WorkspaceLspRuntime> = {},
): WorkspaceLspRuntime {
  const defaults: WorkspaceLspRuntime = {
    acknowledgeRemovedTrackedFiles: () => {},
    bulkTrackFiles: unstubbed("bulkTrackFiles"),
    captureCodeActionEdit: unstubbed("captureCodeActionEdit"),
    closeFile: () => {},
    codeActions: unstubbed("codeActions"),
    definition: unstubbed("definition"),
    documentSymbols: unstubbed("documentSymbols"),
    fileDiagnostics: unstubbed("fileDiagnostics"),
    getOpenDocumentContent: unstubbed("getOpenDocumentContent"),
    getOpenDocumentVersion: unstubbed("getOpenDocumentVersion"),
    getOutstandingDiagnosticSummary: unstubbed("getOutstandingDiagnosticSummary"),
    getOutstandingDiagnostics: unstubbed("getOutstandingDiagnostics"),
    getProjectServers: unstubbed("getProjectServers"),
    getWorkspaceDiagnosticSummary: unstubbed("getWorkspaceDiagnosticSummary"),
    hover: unstubbed("hover"),
    implementation: unstubbed("implementation"),
    isSupportedSourceFile: unstubbed("isSupportedSourceFile"),
    noteWorkspaceChanges: () => {},
    noteWorkspaceWrites: () => {},
    peekRemovedTrackedFiles: () => [],
    pruneMissingFiles: unstubbed("pruneMissingFiles"),
    reconcileWorkspaceFiles: async () => false,
    recoverDiagnostics: unstubbed("recoverDiagnostics"),
    references: unstubbed("references"),
    refreshOpenDiagnostics: unstubbed("refreshOpenDiagnostics"),
    rename: unstubbed("rename"),
    scanWorkspaceSentinels: unstubbed("scanWorkspaceSentinels"),
    scanWorkspaceSources: unstubbed("scanWorkspaceSources"),
    syncWorkspaceSentinelSnapshot: unstubbed("syncWorkspaceSentinelSnapshot"),
    trackFile: unstubbed("trackFile"),
    waitUntilReadyForFile: unstubbed("waitUntilReadyForFile"),
    waitUntilReadyForWorkspace: unstubbed("waitUntilReadyForWorkspace"),
    workspaceSymbol: unstubbed("workspaceSymbol"),
  };
  return { ...defaults, ...overrides };
}
