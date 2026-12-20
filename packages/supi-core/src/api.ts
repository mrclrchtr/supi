// supi-core — shared infrastructure for SuPi extensions.
// Provides XML context tag wrapping, unified config, prompt-surface resolution,
// and shared settings, reporting, and session utilities.
//
// Convenience barrel — excludes git and input to avoid loading Git and Pi editor dependencies.
// For lighter imports, use one of the domain subpaths directly
// (e.g. @mrclrchtr/supi-core/config, @mrclrchtr/supi-core/context).

// Keep nested timeout attribution local to the Bash timeout subpath.
export {
  BASH_TIMEOUT_CONFIG,
  BASH_TIMEOUT_DEBUG_CATEGORY,
  BASH_TIMEOUT_DEFAULTS,
  BASH_TIMEOUT_RETRY_DEBUG_CATEGORY,
  type BashTimeoutConfig,
  type BashTimeoutGuardOptions,
  type BashTimeoutOrigin,
  bashTimeoutRule,
  loadBashTimeoutConfig,
  registerBashTimeoutGuard,
} from "./bash-timeout.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./config.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./context.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./debug.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./evidence-badge.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./footer-registry.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./llm.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./model-selection.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./path.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./project.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./prompt-surface.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./report.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./retired-packages.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./running-preview.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./session.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./settings.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./spill.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./spinner-frames.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./status-spinner.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./terminal.ts";
// biome-ignore lint/performance/noReExportAll: intentional convenience barrel
export * from "./tui.ts";
