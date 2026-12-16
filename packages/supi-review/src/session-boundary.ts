import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

/**
 * Session-bound persistence boundary over the owning Pi session.
 *
 * Every read and write re-reads the current owning session, so an unavailable or replaced
 * session is observed before any entry is appended.
 */
export interface PiSessionBoundary {
  /** Current owning session identity, or undefined when the session is unavailable. */
  sessionId(): string | undefined;
  /** Active branch entries of the owning session, or an empty list when unavailable. */
  branch(): readonly unknown[];
  /** Append one custom entry to the owning session; throws when the session is unavailable. */
  appendEntry(customType: string, data: unknown): void;
}

/** Bind a Pi extension session to the record boundary. */
export function createPiSessionBoundary(
  pi: Pick<ExtensionAPI, "appendEntry">,
  current: () => Pick<ExtensionContext, "sessionManager"> | undefined,
): PiSessionBoundary {
  return {
    sessionId: () => readSessionId(current),
    branch: () => readBranch(current),
    appendEntry: (customType, data) => pi.appendEntry(customType, data),
  };
}

function readSessionId(
  current: () => Pick<ExtensionContext, "sessionManager"> | undefined,
): string | undefined {
  try {
    const id = current()?.sessionManager.getSessionId();
    return typeof id === "string" && id.length > 0 ? id : undefined;
  } catch {
    return undefined;
  }
}

/** Read the active branch of one Pi context, or an empty list when it is unavailable. */
export function readActiveBranch(
  ctx: Pick<ExtensionContext, "sessionManager"> | undefined,
): readonly unknown[] {
  try {
    return ctx?.sessionManager.getBranch() ?? [];
  } catch {
    return [];
  }
}

function readBranch(
  current: () => Pick<ExtensionContext, "sessionManager"> | undefined,
): readonly unknown[] {
  return readActiveBranch(current());
}
