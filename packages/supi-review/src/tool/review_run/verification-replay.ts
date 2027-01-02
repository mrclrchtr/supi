import { isUtf8 } from "node:buffer";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { expectedGitExitOutput } from "@mrclrchtr/supi-core/git";
import { sanitizeReviewFailureText } from "../../failure-text.ts";
import { runGit, runGitAllowExit, runGitBuffer } from "../../git-command.ts";
import { withScratchIndex } from "../../scratch-index.ts";
import { parseNameStatus } from "../../target/change-metadata.ts";
import { DIFF_FLAGS, splitPatchFiles } from "../../target/diff.ts";
import { unavailable } from "./verification-messages.ts";

/** Never abbreviate either side of the comparison in a Reviewer Packet. */
const MAX_REPLAY_BYTES = 16_000;

async function hasGrafts(cwd: string, signal?: AbortSignal) {
  const path = await runGit(cwd, ["rev-parse", "--git-path", "info/grafts"], undefined, signal);
  try {
    return (await stat(resolve(cwd, path.trimEnd()))).size > 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function checkSize(upstream: Buffer, fixes: Buffer) {
  if (!fixes.length)
    return unavailable(
      "A clean replay has no corrections to verify. Check upstream interactions. No verdict transfers.",
    );
  if (upstream.length + fixes.length > MAX_REPLAY_BYTES)
    return unavailable(
      `Upstream ${upstream.length} bytes + corrections ${fixes.length} bytes exceed the combined limit of ${MAX_REPLAY_BYTES} bytes. Inspect both diffs separately.`,
    );
  return undefined;
}

function textProblem(patch: Buffer) {
  if (!isUtf8(patch)) return "invalid UTF-8";
  if (patch.includes(0)) return "NUL byte";
  const text = patch.toString();
  if (/^GIT binary patch/m.test(text)) return "binary patch";
  if (/^(?:new file |deleted file |old |new )mode 160000|^index .* 160000$/m.test(text))
    return "submodule change";
  return undefined;
}

/** Ask Git for paths only on failure. Never quote a patch or private Git error. */
async function checkText(label: string, patch: Buffer, paths: () => Promise<Buffer>) {
  const problem = textProblem(patch);
  if (!problem) return undefined;
  const parts = splitPatchFiles(patch);
  // A type change has one status record but two patches: deletion and addition.
  const names = parseNameStatus((await paths()).toString()).flatMap(({ status, path }) =>
    status === "T" ? [path, path] : [path],
  );
  const path =
    names.length === parts.length &&
    names[parts.findIndex((part) => textProblem(part) === problem)];
  const location = path ? ` at ${sanitizeReviewFailureText(JSON.stringify(path))}` : "";
  return unavailable(`${label} diff${location}: ${problem}. Inspect the change separately.`);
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
  if (drivers) return unavailable("Custom merge drivers are not supported for verification.");
  if (await runGit(cwd, ["replace", "--list"], undefined, signal))
    return unavailable("Replacement objects prevent exact replay.");
  if (await hasGrafts(cwd, signal)) return unavailable("Git grafts prevent exact replay.");
  const parents = await runGit(
    cwd,
    ["show", "--no-patch", "--no-show-signature", "--format=%P", previous, tip, "--"],
    undefined,
    signal,
  );
  const common = await runGitAllowExit(cwd, ["merge-base", previous, currentBase], [1], { signal });
  if (parents.trimEnd() !== `${base}\n${currentBase}` || common.trim() !== base) {
    return unavailable("Expected a single reviewed commit replayed onto an advanced base.");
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
          return unavailable("Replay has conflicts. Request a full review of the resolution.");
        throw error;
      }
      if (tree.length !== tip.length || !/^[0-9a-f]+$/.test(tree))
        return unavailable("Missing replay tree.");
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
        return unavailable("The replay changes the reviewed patch. Request a fresh full review.");
      }
      const upstream = await diff(base, currentBase);
      const fixes = await diff(tree, tip);
      const names = (from: string, to: string) => diff(from, to, ["--name-status", "-z"]);
      const problem =
        checkSize(upstream, fixes) ??
        (await checkText("Upstream", upstream, () => names(base, currentBase))) ??
        (await checkText("Corrections", fixes, () => names(tree, tip)));
      if (problem) return problem;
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
