import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  changelogHeadingError,
  isBreaking,
  isFeature,
  remoteTagFailureHint,
  topHeading,
} from "../changelog-headings.mjs";

const ROOT = join(import.meta.dirname, "../..");

it.each([
  [{ code: "ETIMEDOUT", stderr: "Could not read from remote repository" }, "timed out"],
  [{ stderr: "git@github.com: Permission denied (publickey)." }, "SSH"],
  [
    {
      stderr: "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    },
    "credentials",
  ],
  [
    {
      stderr:
        "fatal: unable to access 'https://token@example.com': Could not resolve host: example.com",
    },
    "network",
  ],
  [{ stderr: "remote: Repository not found." }, "URL"],
  [{ stderr: "unexpected error: https://token@example.com" }, "git ls-remote"],
])("provides safe recovery guidance for remote tag failures (%#)", (cause, expected) => {
  const hint = remoteTagFailureHint(cause);
  expect(hint).toContain(expected);
  expect(hint).not.toContain("token");
});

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

  expect(changelogHeadingError(released, tops, "patch")).toBeNull();
});

describe("changelogHeadingError for a breaking commit", () => {
  const tops = { review: "18.1.0", "ask-user": "19.0.0", web: "18.0.0" };

  it("names the unreleased headings below the next major version", () => {
    const error = changelogHeadingError("18.0.0", tops, "major");

    expect(error).toContain("## [19.0.0]");
    expect(error).toContain("review: 18.1.0");
    expect(error).not.toContain("ask-user");
    expect(error).not.toContain("web");
  });

  it("accepts headings already on the next major version", () => {
    expect(changelogHeadingError("18.0.0", { ...tops, review: "19.0.0" }, "major")).toBeNull();
  });

  it.each([
    ["fix(ask-user)!: drop a field", true],
    ["fix: drop a field\n\nBREAKING CHANGE: the field is gone", true],
    ["fix: mention a BREAKING CHANGE: in prose", false],
  ])("detects a breaking message: %s", (message, expected) => {
    expect(isBreaking(message)).toBe(expected);
  });
});

describe("changelogHeadingError for a non-breaking commit", () => {
  // A feat commit raises the release to a minor version; notes already prepared under the patch
  // version must move to it, so the message names that target instead of only the mismatch.
  it("names the minor version a feat commit requires", () => {
    const error = changelogHeadingError(
      "20.0.0",
      { web: "20.0.1", extras: "20.1.0", lsp: "20.0.0" },
      "minor",
    );

    expect(error).toContain("## [20.1.0]");
    expect(error).toContain("web: 20.0.1");
    expect(error).not.toContain("extras");
  });

  it("keeps the highest prepared heading when it exceeds the commit's bump", () => {
    const error = changelogHeadingError("20.0.0", { web: "20.0.1", extras: "20.1.0" }, "patch");

    expect(error).toContain("## [20.1.0]");
  });

  it.each([
    ["feat(extras): add a notice", true],
    ["feat!: drop a command", true],
    ["fix(feat): typo", false],
  ])("detects a feature message: %s", (message, expected) => {
    expect(isFeature(message)).toBe(expected);
  });
});
