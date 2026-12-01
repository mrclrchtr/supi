/**
 * Add inert workspace file-change tracking to a partial LspManager fake, so
 * runtime tests that do not cover change detection need not stub it.
 */
export function withInertFileTracking<T extends object>(manager: T): T {
  return Object.assign(manager, {
    startWorkspaceFileTracking: async () => {},
    reconcileWorkspaceFiles: async () => {},
    ...manager,
  });
}
