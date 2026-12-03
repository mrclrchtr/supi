import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { changelogHeadingError, isBreaking, topHeading } from "../changelog-headings.mjs";

const ROOT = join(import.meta.dirname, "../..");

// All packages share one release version, so notes prepared for the next release must share
// one heading. A heading renamed in some changelogs (for example 17.1.0 → 18.0.0 after a
// breaking change) but not in others would ship notes under a version that never exists.
it("prepares unreleased package changelog notes under one shared version", () => {
  const released = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
  const tops = {};
  for (const name of readdirSync(join(ROOT, "packages"))) {
    const path = join(ROOT, "packages", name, "CHANGELOG.md");
    if (existsSync(path)) tops[name] = topHeading(readFileSync(path, "utf8"));
  }

  expect(changelogHeadingError(released, tops, false)).toBeNull();
});

describe("changelogHeadingError for a breaking commit", () => {
  const tops = { review: "18.1.0", "ask-user": "19.0.0", web: "18.0.0" };

  it("names the unreleased headings below the next major version", () => {
    const error = changelogHeadingError("18.0.0", tops, true);

    expect(error).toContain("## [19.0.0]");
    expect(error).toContain("review: 18.1.0");
    expect(error).not.toContain("ask-user");
    expect(error).not.toContain("web");
  });

  it("accepts headings already on the next major version", () => {
    expect(changelogHeadingError("18.0.0", { ...tops, review: "19.0.0" }, true)).toBeNull();
  });

  it.each([
    ["fix(ask-user)!: drop a field", true],
    ["fix: drop a field\n\nBREAKING CHANGE: the field is gone", true],
    ["fix: mention a BREAKING CHANGE: in prose", false],
  ])("detects a breaking message: %s", (message, expected) => {
    expect(isBreaking(message)).toBe(expected);
  });
});
