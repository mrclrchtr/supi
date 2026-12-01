/**
 * Landing Status for the SuPi footer.
 *
 * Shows whether the current branch is Landed: every commit on it is reachable
 * from the local Default Branch, as after a fast-forward landing. Only
 * ancestry counts; squash or cherry-pick integrations are not detected.
 */
import type { ThemeColor } from "@earendil-works/pi-coding-agent";
import { git } from "./footer-git-status.ts";
import type { FooterGlyphs } from "./footer-icons.ts";

export interface LandingStatus {
  /** Local Default Branch the current branch is compared with. */
  base: string;
  /** Commits on the current branch that are not on the Default Branch. */
  ahead: number;
  /** Commits on the Default Branch that are not on the current branch. */
  behind: number;
}

const FALLBACK_DEFAULT_BRANCHES = ["main", "master"];

/**
 * Read the Landing Status for `cwd`.
 *
 * Returns null outside a repository, on detached HEAD, on the Default Branch
 * itself, when no local Default Branch exists, or on failure.
 */
export async function readLandingStatus(cwd: string): Promise<LandingStatus | null> {
  const branch = (await git(["symbolic-ref", "--quiet", "--short", "HEAD"], cwd))?.trim();
  if (!branch) return null;
  const base = await resolveDefaultBranch(cwd);
  if (!base || base === branch) return null;
  const counts = await git(
    ["rev-list", "--left-right", "--count", `refs/heads/${base}...HEAD`],
    cwd,
  );
  return counts === null ? null : parseLandingCounts(base, counts);
}

/** Local Default Branch: the branch `origin/HEAD` names, then `main`, then `master`. */
async function resolveDefaultBranch(cwd: string): Promise<string | null> {
  const originHead = (
    await git(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], cwd)
  )?.trim();
  const fromOrigin = originHead?.startsWith("origin/") ? originHead.slice("origin/".length) : "";
  const candidates = [...new Set([fromOrigin, ...FALLBACK_DEFAULT_BRANCHES].filter(Boolean))];
  for (const candidate of candidates) {
    if (
      (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${candidate}`], cwd)) !== null
    ) {
      return candidate;
    }
  }
  return null;
}

/** Parse `git rev-list --left-right --count <base>...HEAD` output (`behind<TAB>ahead`). */
export function parseLandingCounts(base: string, stdout: string): LandingStatus | null {
  const match = stdout.trim().match(/^(\d+)\s+(\d+)$/);
  if (!match) return null;
  return { base, behind: Number(match[1]), ahead: Number(match[2]) };
}

/** Format the Landing Status, e.g. `→main ⇡3 ⇣17` or `✓main`. */
export function formatLandingStatus(
  status: LandingStatus,
  glyphs: FooterGlyphs,
  style: (color: ThemeColor, text: string) => string = (_color, text) => text,
): string {
  const parts =
    status.ahead === 0
      ? [style("success", `${glyphs.landed}${status.base}`)]
      : [
          style("muted", `${glyphs.landingBase}${status.base}`),
          style("accent", `${glyphs.ahead}${status.ahead}`),
        ];
  if (status.behind > 0) parts.push(style("warning", `${glyphs.behind}${status.behind}`));
  return parts.join(" ");
}
