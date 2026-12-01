import type { LspManager } from "../manager/manager.ts";

/**
 * Manager operations the workspace runtime uses. The runtime depends on this
 * narrow view instead of the manager class, so test doubles implement it
 * completely and a new dependency becomes a compile error in each double.
 */
export type WorkspaceRuntimeManager = Pick<
  LspManager,
  | "acknowledgeRemovedTrackedFiles"
  | "bulkTrackFiles"
  | "canServeFile"
  | "clearAllPullResultIds"
  | "closeFile"
  | "enrollRenameDocuments"
  | "ensureFileOpen"
  | "getCwd"
  | "getDiagnosticSnapshot"
  | "getKnownProjectServers"
  | "getOpenDocumentContent"
  | "getOpenDocumentVersion"
  | "getOutstandingDiagnosticsSnapshot"
  | "getOutstandingDiagnosticSummarySnapshot"
  | "getProcessCrashRecoveryReportForFile"
  | "getRunningClientNames"
  | "getScopeDecisionSummary"
  | "hasConfiguredServerForFile"
  | "hasFailedStartupForFile"
  | "isSupportedSourceFile"
  | "noteWorkspaceChanges"
  | "noteWorkspaceWrites"
  | "peekRemovedTrackedFiles"
  | "pruneMissingFiles"
  | "reconcileWorkspaceFiles"
  | "recoverWorkspaceDiagnostics"
  | "refreshOpenDiagnostics"
  | "scanWorkspaceSentinels"
  | "scanWorkspaceSources"
  | "shutdownAll"
  | "startWorkspaceFileTracking"
  | "syncFileAndGetDiagnostics"
  | "syncWorkspaceSentinelSnapshot"
  | "typeScriptProjectCoverageGap"
  | "waitUntilFileReady"
  | "waitUntilWorkspaceReady"
  | "workspaceSymbol"
>;
