// Variants that load `supi-pi-patches` itself. Frozen like those in variants.mjs.

const PACKAGE = "packages/supi-pi-patches/src/extension.ts";

// Copies of BASH_HINTS (packages/supi-pi-patches/src/bash-hints.ts) and of Pi's codemode rule
// (UPSTREAM_PROMPT_GUIDELINES in codemode-guidance.ts) as of the first ablation runs.
const PACKAGE_BASH_HINTS = [
  "Each bash call starts fresh in the working directory, so don't `cd` there first.",
  "`head`/`tail` count lines, and CLI JSON is often a single line. Pick fields with `jq` instead.",
  "`rg`: add `--hidden` to include hidden dirs; on no match it exits 1 (`-c` prints nothing), so append `|| true` / `|| echo 0` where that's expected. `-h` prints help; omit filenames with `-I`.",
];
const PI_CODEMODE_RULE =
  "Use codemode to batch independent tool calls (Promise.allSettled), chain them, or filter large output, instead of many separate calls.";

export const PACKAGE_VARIANTS = {
  // supi-pi-patches as it ships: facts about the tools, no file tool rules.
  package: { extensions: [PACKAGE] },
  // Ablations of the package, one patch removed each; compare with `--control package`.
  "package-no-bash-hints": {
    extensions: [PACKAGE],
    removeToolGuidelines: { bash: PACKAGE_BASH_HINTS },
  },
  // Pi's own codemode rule instead of the package's rules, and no Jev reference.
  "package-no-codemode-guidance": {
    extensions: [PACKAGE],
    replaceToolGuidelines: { codemode: [PI_CODEMODE_RULE] },
    removeSections: ["jev_classification"],
  },
};
