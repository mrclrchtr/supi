import { describe, expect, it } from "vitest";
import { changelogCommitTypeError } from "../changelog-commit-type.mjs";

const ADDS_NOTE = "@@ -3,2 +3,3 @@\n ## [2.0.0]\n \n+- RPC clients receive the status.\n";
const REWORDS_NOTE = "@@ -3,3 +3,3 @@\n ## [2.0.0]\n \n-- Old wording.\n+- New wording.\n";

describe("changelogCommitTypeError", () => {
  it("rejects a refactor that adds a package changelog note", () => {
    expect(changelogCommitTypeError("refactor(footer): publish entries", ADDS_NOTE)).toMatch(
      /root changelog includes only feat, fix, perf, revert/,
    );
  });

  it.each([
    "feat(review): show a Review Indicator",
    "fix!: drop a setting",
    "docs(changelog): move notes to 18.0.0",
    "chore: release 18.0.0",
  ])("accepts %s", (header) => {
    expect(changelogCommitTypeError(header, ADDS_NOTE)).toBeNull();
  });

  it("accepts a non-note type that only rewords or removes notes", () => {
    expect(changelogCommitTypeError("refactor(pi-patches): drop a rule", REWORDS_NOTE)).toBeNull();
  });
});
