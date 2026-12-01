import { createHash } from "node:crypto";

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
