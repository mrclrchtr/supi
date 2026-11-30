// Variants that change what a bash result puts into the context. Frozen like those in variants.mjs.

/**
 * Pi's bash keeps the last 2000 lines or 50 kB of an output and has no limit per line, so one line
 * of bundled code can fill the result. Pi's own grep tool cuts lines at 500 characters.
 */
export const LINE_LIMIT_V1 = {
  maxChars: 2000,
  note: "[{count} lines longer than {max} characters were cut. To see more of such a line, print a part of it, for example with `rg -o` or `cut -c`.]",
};

export const OUTPUT_VARIANTS = {
  "truncate-v1": { bashLineLimit: LINE_LIMIT_V1 },
};
