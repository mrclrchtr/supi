import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getFooterGlyphs } from "../../src/footer-icons.ts";
import {
  formatLandingStatus,
  parseLandingCounts,
  readLandingStatus,
} from "../../src/footer-landing-status.ts";

describe("parseLandingCounts", () => {
  it("reads behind and ahead from left-right counts", () => {
    expect(parseLandingCounts("main", "17\t3\n")).toEqual({ base: "main", behind: 17, ahead: 3 });
    expect(parseLandingCounts("main", "")).toBeNull();
  });
});

describe("formatLandingStatus", () => {
  const unicode = getFooterGlyphs("unicode");

  it("marks a Landed branch and still shows how far it is behind", () => {
    expect(formatLandingStatus({ base: "main", ahead: 0, behind: 0 }, unicode)).toBe("✓main");
    expect(formatLandingStatus({ base: "main", ahead: 0, behind: 4 }, unicode)).toBe("✓main ↓4");
  });

  it("shows ahead and behind counts for a branch that is not Landed", () => {
    expect(formatLandingStatus({ base: "main", ahead: 3, behind: 17 }, unicode)).toBe(
      "→main ↑3 ↓17",
    );
    expect(
      formatLandingStatus({ base: "main", ahead: 2, behind: 0 }, getFooterGlyphs("ascii")),
    ).toBe("->main ^2");
  });
});

describe("readLandingStatus", () => {
  let repo: string | undefined;

  afterEach(() => {
    if (repo) rmSync(repo, { recursive: true, force: true });
    repo = undefined;
  });

  function setup(defaultBranch: string): (...args: string[]) => void {
    repo = mkdtempSync(join(tmpdir(), "supi-landing-"));
    const cwd = repo;
    const run = (...args: string[]) => {
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd,
        stdio: "ignore",
        // Ignore user config such as commit signing or hooks.
        env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
      });
    };
    run("init", "-q", "-b", defaultBranch);
    run("commit", "-q", "--allow-empty", "-m", "base");
    return run;
  }

  it("compares a branch with the local Default Branch until it is fast-forwarded", async () => {
    const run = setup("main");
    const cwd = repo as string;
    expect(await readLandingStatus(cwd)).toBeNull();

    run("switch", "-q", "-c", "feature");
    run("commit", "-q", "--allow-empty", "-m", "work");
    expect(await readLandingStatus(cwd)).toEqual({ base: "main", ahead: 1, behind: 0 });

    run("branch", "-f", "main", "feature");
    expect(await readLandingStatus(cwd)).toEqual({ base: "main", ahead: 0, behind: 0 });

    run("switch", "-q", "--detach");
    expect(await readLandingStatus(cwd)).toBeNull();
  });

  it("falls back to master and hides the status without a Default Branch", async () => {
    const run = setup("master");
    const cwd = repo as string;
    run("switch", "-q", "-c", "feature");
    expect(await readLandingStatus(cwd)).toEqual({ base: "master", ahead: 0, behind: 0 });

    run("branch", "-q", "-m", "master", "trunk");
    expect(await readLandingStatus(cwd)).toBeNull();
  });
});
