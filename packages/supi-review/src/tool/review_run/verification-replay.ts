import { isUtf8 } from "node:buffer";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { expectedGitExitOutput } from "@mrclrchtr/supi-core/git";
import { runGit, runGitAllowExit, runGitBuffer } from "../../git-command.ts";
import { withScratchIndex } from "../../scratch-index.ts";
import { DIFF_FLAGS } from "../../target/diff.ts";

/** Never abbreviate either side of the comparison in a Reviewer Packet. */
const MAX_REPLAY_BYTES = 16_000;

function requireFull(reason: string) {
  return { kind: "full_review_required", reason } as const;
}

async function hasGrafts(cwd: string, signal?: AbortSignal) {
  const path = await runGit(cwd, ["rev-parse", "--git-path", "info/grafts"], undefined, signal);
  try {
    return (await stat(resolve(cwd, path.trimEnd()))).size > 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function inspectable(patch: Buffer) {
  return (
    isUtf8(patch) &&
    !patch.includes(0) &&
    !/^(GIT binary patch|(?:new file |deleted file |old |new )mode 160000|index .* 160000$)/m.test(
      patch.toString(),
    )
  );
}

function inspectablePair(upstream: Buffer, fixes: Buffer) {
  return (
    upstream.length + fixes.length <= MAX_REPLAY_BYTES &&
    inspectable(upstream) &&
    inspectable(fixes)
  );
}

/**
 * Replay exactly one reviewed commit without writing objects to the caller's repository.
 * Require identical blob and mode transitions, then expose both remaining diffs in full:
 * Git can establish attribution boundaries, not independence from an upstream dependency.
 */
export async function reconstructReplay(input: {
  cwd: string;
  base: string;
  previous: string;
  currentBase: string;
  tip: string;
  signal?: AbortSignal;
}) {
  const { cwd, base, previous, currentBase, tip, signal } = input;
  // A replay must not invoke a configured merge program or consult substituted commits.
  const drivers = await runGitAllowExit(
    cwd,
    ["config", "--name-only", "--get-regexp", "^merge\\..*\\.driver$"],
    [1],
    { signal },
  );
  if (drivers) return requireFull("Custom merge drivers are not supported for verification.");
  if (await runGit(cwd, ["replace", "--list"], undefined, signal))
    return requireFull("Replacement objects prevent exact replay.");
  if (await hasGrafts(cwd, signal)) return requireFull("Git grafts prevent exact replay.");
  const parents = await runGit(
    cwd,
    ["show", "--no-patch", "--no-show-signature", "--format=%P", previous, tip, "--"],
    undefined,
    signal,
  );
  const common = await runGitAllowExit(cwd, ["merge-base", previous, currentBase], [1], { signal });
  if (parents.trimEnd() !== `${base}\n${currentBase}` || common.trim() !== base) {
    return requireFull("Expected a single reviewed commit replayed onto an advanced base.");
  }
  return withScratchIndex(
    cwd,
    async (index) => {
      let tree: string;
      try {
        tree = (
          await runGit(
            cwd,
            [
              "-c",
              "merge.renormalize=false",
              "merge-tree",
              "--write-tree",
              `--merge-base=${base}`,
              currentBase,
              previous,
            ],
            index,
            signal,
          )
        ).trim();
      } catch (error) {
        if (expectedGitExitOutput(error, [1]) !== undefined)
          return requireFull("Replay has conflicts.");
        throw error;
      }
      if (tree.length !== tip.length || !/^[0-9a-f]+$/.test(tree))
        return requireFull("Missing replay tree.");
      const diff = (from: string, to: string, flags: readonly string[] = DIFF_FLAGS) =>
        runGitBuffer(
          cwd,
          [
            "diff",
            "--ignore-submodules=none",
            "--submodule=short",
            "--no-color",
            "--no-renames",
            ...flags,
            from,
            to,
            "--",
          ],
          index,
          signal,
        );
      const raw = (from: string, to: string) => diff(from, to, ["--raw", "--no-abbrev", "-z"]);
      const original = await raw(base, previous);
      if (!original.length || !original.equals(await raw(currentBase, tree))) {
        return requireFull("The replay changes the reviewed patch.");
      }
      const upstream = await diff(base, currentBase);
      const fixes = await diff(tree, tip);
      if (!fixes.length)
        return requireFull("A clean replay has no corrections to verify. No verdict transfers.");
      if (!inspectablePair(upstream, fixes)) {
        return requireFull("Upstream and correction diffs must be bounded, inspectable text.");
      }
      return {
        kind: "replayed",
        base,
        previous,
        currentBase,
        tip,
        tree,
        upstream: upstream.toString(),
        fixes: fixes.toString(),
      } as const;
    },
    signal,
  );
}
