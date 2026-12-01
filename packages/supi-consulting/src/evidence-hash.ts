import { createHash } from "node:crypto";
import { normalize as normalizePath } from "node:path";

/** Hash evidence references before they cross the private agent adapter boundary. */
export function hashEvidence(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Hash a source URL without its fragment. A fragment names a position in the same page,
 * so a cited `…/api#section` matches the fetched `…/api`.
 */
export function hashSourceUrl(value: string): string {
  try {
    const url = new URL(value);
    url.hash = "";
    return hashEvidence(url.href);
  } catch {
    return hashEvidence(value);
  }
}

/** Hash an optional source URL without its fragment. */
export function hashOptionalSourceUrl(value: string | undefined): string | undefined {
  return value ? hashSourceUrl(value) : undefined;
}

/** Normalize a workspace-relative evidence path before hashing or comparing it. */
export function normalizeWorkspacePath(value: string): string {
  return normalizePath(value.replaceAll("\\", "/")).replace(/^\.\//, "");
}
