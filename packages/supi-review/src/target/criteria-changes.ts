import type {
  ReviewCriteriaChange,
  ReviewCriteriaIdentity,
  ReviewIssueIdentity,
  ReviewProfileIdentity,
} from "../criteria-types.ts";
import type { ReviewTask } from "../types.ts";
import type { TaskCriteria } from "./criteria.ts";
import { excerptSha256, sha256 } from "./hash.ts";
import { instructionFilesForMode, type ReviewInstructionFiles } from "./instruction-files.ts";

function comparePath(left: { path: string }, right: { path: string }): number {
  return left.path.localeCompare(right.path, "en");
}

function sameSelections(
  left: readonly (readonly string[] | null)[],
  right: readonly (readonly string[] | null)[],
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sortedUnion(left: Iterable<string>, right: Iterable<string>): string[] {
  return [...new Set([...left, ...right])].sort((a, b) => a.localeCompare(b, "en"));
}

/** Capture the durable, effective Review Criteria identity of one task at its checkpoint. */
export function buildReviewCriteriaIdentity(
  task: ReviewTask,
  criteria: TaskCriteria | undefined,
  instructionFiles: ReviewInstructionFiles,
): ReviewCriteriaIdentity {
  const effectiveInstructions = instructionFilesForMode(instructionFiles, task.mode);
  return {
    ...(criteria?.profile
      ? {
          profile: {
            id: criteria.profile.id,
            origin: criteria.profile.origin,
            ...(criteria.profile.manifest
              ? {
                  manifest: {
                    path: criteria.profile.manifest.path,
                    sha256: criteria.profile.manifest.sha256,
                  },
                }
              : {}),
          },
        }
      : {}),
    packaged: (criteria?.packaged ?? [])
      .map(({ path, text }) => ({ path, sha256: sha256(text) }))
      .sort(comparePath),
    files: (criteria?.files ?? [])
      .map((file) => ({
        path: file.path,
        selections: file.selections.map((selection) => (selection ? [...selection] : null)),
        sha256: file.hash,
        excerptSha256: excerptSha256(file.excerpts),
      }))
      .sort(comparePath),
    ...(criteria?.issues?.length
      ? {
          issueSources: criteria.issues
            .map(({ identity }) => structuredClone(identity))
            .sort((a, b) => a.githubIssue.localeCompare(b.githubIssue, "en")),
        }
      : {}),
    instructionFiles: {
      ...(effectiveInstructions.root
        ? {
            root: {
              path: effectiveInstructions.root.path,
              sha256: effectiveInstructions.root.sha256,
              lines: effectiveInstructions.root.lines,
            },
          }
        : {}),
      indexed: effectiveInstructions.indexed
        .map((file) => ({ path: file.path, sha256: file.sha256, lines: file.lines }))
        .sort(comparePath),
      deleted: effectiveInstructions.deleted
        .map(({ path }) => path)
        .sort((left, right) => left.localeCompare(right, "en")),
    },
  };
}

function pushProfileChanges(
  changes: ReviewCriteriaChange[],
  previous: ReviewProfileIdentity | undefined,
  current: ReviewProfileIdentity | undefined,
): void {
  if (previous?.id !== current?.id || previous?.origin !== current?.origin) {
    const profile = current?.id ?? previous?.id;
    if (profile) {
      changes.push({
        kind: "profile-origin",
        profile,
        previous: previous?.origin ?? null,
        current: current?.origin ?? null,
      });
    }
  }
  pushManifestChanges(changes, previous?.manifest, current?.manifest);
}

function pushManifestChanges(
  changes: ReviewCriteriaChange[],
  previous: { path: string; sha256: string } | undefined,
  current: { path: string; sha256: string } | undefined,
): void {
  if (!previous && !current) return;
  if (!previous || !current || previous.path !== current.path) {
    if (previous) {
      changes.push({
        kind: "criteria-file",
        path: previous.path,
        status: "removed",
        previousSha256: previous.sha256,
      });
    }
    if (current) {
      changes.push({
        kind: "criteria-file",
        path: current.path,
        status: "added",
        currentSha256: current.sha256,
      });
    }
    return;
  }
  if (previous.sha256 !== current.sha256) {
    changes.push({
      kind: "criteria-file",
      path: current.path,
      status: "changed",
      previousSha256: previous.sha256,
      currentSha256: current.sha256,
    });
  }
}

function pushPackagedChanges(
  changes: ReviewCriteriaChange[],
  previous: ReviewCriteriaIdentity["packaged"],
  current: ReviewCriteriaIdentity["packaged"],
): void {
  const before = new Map(previous.map((file) => [file.path, file]));
  const after = new Map(current.map((file) => [file.path, file]));
  for (const path of sortedUnion(before.keys(), after.keys())) {
    const last = before.get(path);
    const next = after.get(path);
    if (!last && next) {
      changes.push({
        kind: "packaged-criteria",
        path,
        status: "added",
        currentSha256: next.sha256,
      });
    } else if (last && !next) {
      changes.push({
        kind: "packaged-criteria",
        path,
        status: "removed",
        previousSha256: last.sha256,
      });
    } else if (last && next && last.sha256 !== next.sha256) {
      changes.push({
        kind: "packaged-criteria",
        path,
        status: "changed",
        previousSha256: last.sha256,
        currentSha256: next.sha256,
      });
    }
  }
}

type CriteriaSource = ReviewCriteriaIdentity["files"][number] | ReviewIssueIdentity;

function sourceKey(source: CriteriaSource): string {
  return "githubIssue" in source ? source.githubIssue : source.path;
}

function sourceStatus(last?: CriteriaSource, next?: CriteriaSource) {
  if (!last) return "added";
  if (!next) return "removed";
  return "changed";
}

function pushSourceChanges(
  changes: ReviewCriteriaChange[],
  previous: readonly CriteriaSource[],
  current: readonly CriteriaSource[],
): void {
  const before = new Map(previous.map((source) => [sourceKey(source), source]));
  const after = new Map(current.map((source) => [sourceKey(source), source]));
  for (const key of sortedUnion(before.keys(), after.keys())) {
    const last = before.get(key);
    const next = after.get(key);
    const source = next ?? last;
    if (!source) continue;
    if (
      last &&
      next &&
      last.sha256 === next.sha256 &&
      last.excerptSha256 === next.excerptSha256 &&
      sameSelections(last.selections, next.selections)
    ) {
      continue;
    }
    changes.push({
      ...("githubIssue" in source
        ? { kind: "github-issue" as const, githubIssue: key }
        : { kind: "criteria-file" as const, path: key }),
      status: sourceStatus(last, next),
      ...(last
        ? {
            previousSha256: last.sha256,
            previousExcerptSha256: last.excerptSha256,
            previousSelections: last.selections,
          }
        : {}),
      ...(next
        ? {
            currentSha256: next.sha256,
            currentExcerptSha256: next.excerptSha256,
            currentSelections: next.selections,
          }
        : {}),
    });
  }
}

function instructionFileMap(files: ReviewCriteriaIdentity["instructionFiles"]) {
  return new Map([
    ...(files.root ? [[files.root.path, files.root] as const] : []),
    ...files.indexed.map((file) => [file.path, file] as const),
  ]);
}

function deletionTransition(
  changes: ReviewCriteriaChange[],
  path: string,
  previous: ReviewCriteriaIdentity["instructionFiles"],
  current: ReviewCriteriaIdentity["instructionFiles"],
): void {
  const wasDeleted = previous.deleted.includes(path);
  const isDeleted = current.deleted.includes(path);
  if (wasDeleted === isDeleted) return;
  changes.push({
    kind: "instruction-file",
    path,
    status: isDeleted ? "removed" : "added",
  });
}

function pushInstructionFileChanges(
  changes: ReviewCriteriaChange[],
  previous: ReviewCriteriaIdentity["instructionFiles"],
  current: ReviewCriteriaIdentity["instructionFiles"],
): void {
  const before = instructionFileMap(previous);
  const after = instructionFileMap(current);
  const paths = sortedUnion(new Set([...before.keys(), ...after.keys()]), [
    ...previous.deleted,
    ...current.deleted,
  ]);
  for (const path of paths) {
    const last = before.get(path);
    const next = after.get(path);
    if (!last && next) {
      changes.push({
        kind: "instruction-file",
        path,
        status: "added",
        currentSha256: next.sha256,
        currentLines: next.lines,
      });
    } else if (last && !next) {
      changes.push({
        kind: "instruction-file",
        path,
        status: "removed",
        previousSha256: last.sha256,
        previousLines: last.lines,
      });
    } else if (last && next) {
      if (last.sha256 !== next.sha256 || last.lines !== next.lines) {
        changes.push({
          kind: "instruction-file",
          path,
          status: "changed",
          previousSha256: last.sha256,
          currentSha256: next.sha256,
          previousLines: last.lines,
          currentLines: next.lines,
        });
      }
    } else {
      deletionTransition(changes, path, previous, current);
    }
  }
}

/** Report structured differences between a predecessor checkpoint and current resolved criteria. */
export function diffReviewCriteria(
  previous: ReviewCriteriaIdentity,
  current: ReviewCriteriaIdentity,
): ReviewCriteriaChange[] {
  const changes: ReviewCriteriaChange[] = [];
  pushProfileChanges(changes, previous.profile, current.profile);
  pushPackagedChanges(changes, previous.packaged, current.packaged);
  pushSourceChanges(changes, previous.files, current.files);
  pushSourceChanges(changes, previous.issueSources ?? [], current.issueSources ?? []);
  pushInstructionFileChanges(changes, previous.instructionFiles, current.instructionFiles);
  return changes;
}
