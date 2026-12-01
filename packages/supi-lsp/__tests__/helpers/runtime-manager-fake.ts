// biome-ignore-all lint/security/noSecrets: the strings are method names in error messages.
import type { WorkspaceRuntimeManager } from "../../src/session/runtime-manager.ts";

function unstubbed(name: string): () => never {
  return () => {
    throw new Error(`Unstubbed manager.${name}() in a runtime test; pass it as an override.`);
  };
}

/**
 * Complete manager double for workspace runtime tests. Queries throw until a
 * test overrides them; notifications and lifecycle hooks are inert. Every
 * manager operation the runtime uses is listed here, so a new one is a compile
 * error in this file instead of a runtime failure across test files.
 */
export function createRuntimeManagerFake(
  overrides: Partial<WorkspaceRuntimeManager> = {},
): WorkspaceRuntimeManager {
  const defaults: WorkspaceRuntimeManager = {
    acknowledgeRemovedTrackedFiles: () => {},
    bulkTrackFiles: unstubbed("bulkTrackFiles"),
    canServeFile: unstubbed("canServeFile"),
    clearAllPullResultIds: () => {},
    closeFile: () => {},
    enrollRenameDocuments: unstubbed("enrollRenameDocuments"),
    ensureFileOpen: unstubbed("ensureFileOpen"),
    getCwd: unstubbed("getCwd"),
    getDiagnosticSnapshot: unstubbed("getDiagnosticSnapshot"),
    getKnownProjectServers: unstubbed("getKnownProjectServers"),
    getOpenDocumentContent: unstubbed("getOpenDocumentContent"),
    getOpenDocumentVersion: unstubbed("getOpenDocumentVersion"),
    getOutstandingDiagnosticsSnapshot: unstubbed("getOutstandingDiagnosticsSnapshot"),
    getOutstandingDiagnosticSummarySnapshot: unstubbed("getOutstandingDiagnosticSummarySnapshot"),
    getProcessCrashRecoveryReportForFile: unstubbed("getProcessCrashRecoveryReportForFile"),
    getRunningClientNames: unstubbed("getRunningClientNames"),
    getScopeDecisionSummary: unstubbed("getScopeDecisionSummary"),
    hasConfiguredServerForFile: unstubbed("hasConfiguredServerForFile"),
    hasFailedStartupForFile: unstubbed("hasFailedStartupForFile"),
    isSupportedSourceFile: unstubbed("isSupportedSourceFile"),
    noteWorkspaceChanges: () => {},
    noteWorkspaceWrites: () => {},
    peekRemovedTrackedFiles: () => [],
    pruneMissingFiles: unstubbed("pruneMissingFiles"),
    reconcileWorkspaceFiles: async () => false,
    recoverWorkspaceDiagnostics: unstubbed("recoverWorkspaceDiagnostics"),
    refreshOpenDiagnostics: unstubbed("refreshOpenDiagnostics"),
    scanWorkspaceSentinels: unstubbed("scanWorkspaceSentinels"),
    scanWorkspaceSources: unstubbed("scanWorkspaceSources"),
    shutdownAll: async () => {},
    startWorkspaceFileTracking: async () => {},
    syncFileAndGetDiagnostics: unstubbed("syncFileAndGetDiagnostics"),
    syncWorkspaceSentinelSnapshot: unstubbed("syncWorkspaceSentinelSnapshot"),
    typeScriptProjectCoverageGap: unstubbed("typeScriptProjectCoverageGap"),
    waitUntilFileReady: unstubbed("waitUntilFileReady"),
    waitUntilWorkspaceReady: unstubbed("waitUntilWorkspaceReady"),
    workspaceSymbol: unstubbed("workspaceSymbol"),
  };
  return { ...defaults, ...overrides };
}
