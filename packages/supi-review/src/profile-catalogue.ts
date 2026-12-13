import { readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { declareSupiProjectResource, type SupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { recordDebugEvent } from "@mrclrchtr/supi-core/debug";
import { resolveGitRepositoryRoot } from "./git-command.ts";
import { packageProfiles } from "./package-profiles.ts";
import { REVIEW_LIMITS } from "./review-limits.ts";
import { readProfile } from "./review-profile.ts";

declareSupiProjectResource("reviews");

/** The only manifest data exposed to the containing Agent. */
export interface ReviewProfileSummary {
  id: string;
  description: string;
  /** A rejected project override must not expose the package method instead. */
  unavailable?: boolean;
}

const MAX_PROFILES = REVIEW_LIMITS.profileCount;

/** Discover the session's choices once. Execution reads the selected manifest from the snapshot. */
export async function discoverReviewProfiles(
  cwd: string,
  trust: SupiProjectTrust,
): Promise<ReviewProfileSummary[]> {
  if (!trust.trusted) return [];
  const root = await resolveGitRepositoryRoot(cwd).catch(() => undefined);
  if (!root) return [];
  const directory = join(root, ".pi/supi/reviews");
  const warn = (message: string) =>
    recordDebugEvent({
      source: "supi-review",
      level: "warning",
      category: "profile",
      cwd,
      message,
    });
  const profiles: ReviewProfileSummary[] = [];
  const unavailable = (
    id: string,
    description = `Unavailable project override. Check the manifest and the ${MAX_PROFILES}-profile limit, then run /reload.`,
  ): ReviewProfileSummary => ({
    id,
    description,
    unavailable: true,
  });
  try {
    if ((await realpath(directory)) !== directory) {
      warn("Ignoring a symlinked Review profile directory.");
      return packageProfiles.map(({ id }) =>
        unavailable(
          id,
          "The .pi/supi/reviews path contains a symlink. Use real directories and run /reload.",
        ),
      );
    }
    const entries = await readdir(directory, { withFileTypes: true });
    const ids = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const id of ids) {
      try {
        const { description } = readProfile(root, id);
        if (profiles.length === MAX_PROFILES) {
          warn(`Only the first ${MAX_PROFILES} valid Review profiles are available.`);
          break;
        }
        profiles.push({ id, description });
      } catch (error) {
        warn(`Ignoring Review profile ${id}: ${error}`);
      }
    }
    // Even an invalid or over-limit project entry shadows the same package ID.
    for (const { id } of packageProfiles) {
      if (
        entries.some((entry) => entry.name === id) &&
        !profiles.some((profile) => profile.id === id)
      )
        profiles.push(unavailable(id));
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      warn(`Cannot list Review profiles: ${error}`);
      return packageProfiles.map(({ id }) =>
        unavailable(
          id,
          "Cannot list .pi/supi/reviews. Check that it is a readable directory and run /reload.",
        ),
      );
    }
  }
  return profiles;
}
