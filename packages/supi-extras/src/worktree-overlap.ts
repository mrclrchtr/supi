/**
 * Main Overlap notice.
 *
 * Before each prompt, asks the repository's own devkit (`devkit worktree
 * behind --json`) which commits on local `main` change files that the branch
 * also changes, and tells the agent when that overlap grows, so it rebases
 * before verifying further instead of when `devkit land` aborts.
 *
 * Stays silent without a repository-local devkit (`node_modules/.bin/devkit`),
 * with a devkit that lacks `--json`, without overlap, and on any failure.
 */
import { execFile } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { Box, Text } from "@earendil-works/pi-tui";
import { git } from "./footer-git-status.ts";

const execFileAsync = promisify(execFile);
const DEVKIT_TIMEOUT_MS = 3000;
const MAX_FILES_PER_COMMIT = 10;

/** Message type of the notice in the session. */
export const WORKTREE_OVERLAP_MESSAGE_TYPE = "supi-worktree-overlap";

/** A commit on local `main` that changes files the branch also changes. */
export interface OverlapCommit {
  commit: string;
  subject: string;
  files: string[];
}

/** Result of `devkit worktree behind --json`. */
export interface WorktreeBehind {
  /** Commits on local `main` that the branch lacks. */
  behind: number;
  /** Overlapping commits, newest first. */
  overlap: OverlapCommit[];
}

/** Parse `devkit worktree behind --json` output; null when it does not match the contract. */
export function parseWorktreeBehind(stdout: string): WorktreeBehind | null {
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { behind, overlap } = value as Record<string, unknown>;
  if (typeof behind !== "number" || !Array.isArray(overlap)) return null;
  const commits: OverlapCommit[] = [];
  for (const entry of overlap) {
    if (typeof entry !== "object" || entry === null) return null;
    const { commit, subject, files } = entry as Record<string, unknown>;
    if (typeof commit !== "string" || typeof subject !== "string" || !Array.isArray(files)) {
      return null;
    }
    if (!files.every((file) => typeof file === "string")) return null;
    commits.push({ commit, subject, files });
  }
  return { behind, overlap: commits };
}

/** Run the repository-local devkit in `cwd`'s repository; null when unavailable or on failure. */
export async function readWorktreeBehind(cwd: string): Promise<WorktreeBehind | null> {
  const root = (await git(["rev-parse", "--show-toplevel"], cwd))?.trim();
  if (!root) return null;
  const devkit = join(root, "node_modules", ".bin", "devkit");
  try {
    await access(devkit, constants.X_OK);
    const { stdout } = await execFileAsync(devkit, ["worktree", "behind", "--json"], {
      cwd: root,
      timeout: DEVKIT_TIMEOUT_MS,
    });
    return parseWorktreeBehind(stdout);
  } catch {
    return null;
  }
}

/**
 * Remember which commit/file pairs the agent has been told about.
 * `unseen` returns the overlapping commits with at least one new pair and marks them seen.
 */
export function createOverlapTracker() {
  const seen = new Set<string>();
  const key = (commit: string, file: string) => `${commit}\0${file}`;
  return {
    reset() {
      seen.clear();
    },
    unseen(overlap: OverlapCommit[]): OverlapCommit[] {
      const fresh = overlap.filter((entry) =>
        entry.files.some((file) => !seen.has(key(entry.commit, file))),
      );
      for (const entry of fresh) for (const file of entry.files) seen.add(key(entry.commit, file));
      return fresh;
    },
  };
}

/** Format the notice for the agent. */
export function formatOverlapMessage(commits: OverlapCommit[], behind: number): string {
  const lines = commits.map(({ commit, subject, files }) => {
    const shown = files.slice(0, MAX_FILES_PER_COMMIT).join(", ");
    const more =
      files.length > MAX_FILES_PER_COMMIT ? ` (+${files.length - MAX_FILES_PER_COMMIT} more)` : "";
    return `- ${commit.slice(0, 10)} ${subject}: ${shown}${more}`;
  });
  return [
    `Local \`main\` has new commits that change files this branch also changes (${behind} ${behind === 1 ? "commit" : "commits"} behind \`main\`):`,
    ...lines,
    "Rebase onto `main` now (`git rebase main`) before you continue, so `devkit land` does not stop on these conflicts after the work is verified.",
  ].join("\n");
}

/** Short transcript view of the notice, built from its `details`. */
export function renderOverlapMessage(
  message: { content: unknown; details?: unknown },
  theme: Theme,
): Text {
  const details = message.details as Partial<WorktreeBehind> | undefined;
  if (!details?.overlap || typeof details.behind !== "number") {
    return new Text(typeof message.content === "string" ? message.content : "", 0, 0);
  }
  const lines = [
    `${theme.fg("warning", "main overlaps this branch")} ${theme.fg("dim", `· ${details.behind} behind · rebase now`)}`,
    ...details.overlap.map(
      ({ commit, subject, files }) =>
        `  ${theme.fg("dim", commit.slice(0, 7))} ${subject} ${theme.fg("muted", files.join(", "))}`,
    ),
  ];
  return new Text(lines.join("\n"), 0, 0);
}

/** Tell the agent before each prompt when local `main` gains commits that overlap the branch. */
export default function worktreeOverlap(pi: ExtensionAPI) {
  const tracker = createOverlapTracker();
  pi.registerMessageRenderer(WORKTREE_OVERLAP_MESSAGE_TYPE, (message, options, theme) => {
    const box = new Box(options.outputPad, 0, undefined);
    box.addChild(renderOverlapMessage(message, theme));
    return box;
  });
  // A compaction summary or another tree branch may not hold earlier notices.
  pi.on("session_start", () => tracker.reset());
  pi.on("session_compact", () => tracker.reset());
  pi.on("session_tree", () => tracker.reset());
  pi.on("before_agent_start", async (_event, ctx) => {
    const result = await readWorktreeBehind(ctx.cwd);
    if (!result) return;
    const fresh = tracker.unseen(result.overlap);
    if (fresh.length === 0) return;
    return {
      message: {
        customType: WORKTREE_OVERLAP_MESSAGE_TYPE,
        content: formatOverlapMessage(fresh, result.behind),
        display: true,
        details: { behind: result.behind, overlap: fresh } satisfies WorktreeBehind,
      },
    };
  });
}
