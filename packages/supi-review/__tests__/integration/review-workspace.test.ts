import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useRepositoryTemplate } from "@mrclrchtr/supi-test-utils/git";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveReviewSnapshot } from "../../src/git.ts";
import { materializeReviewWorkspace } from "../../src/workspace/review-workspace.ts";

vi.setConfig({ testTimeout: 20_000 });

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

const initializeRepository = useRepositoryTemplate((cwd) => {
  git(cwd, "init");
  git(cwd, "config", "user.email", "test@example.com");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "config", "core.hooksPath", "/dev/null");
  writeFileSync(join(cwd, "tracked.txt"), "base\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
});

describe("Review Workspace materialization", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "supi-review-workspace-source-"));
    initializeRepository(cwd);
  });

  afterEach(() => rmSync(cwd, { recursive: true, force: true }));

  it("rejects a filesystem target whose canonical patch changed before materialization", async () => {
    writeFileSync(join(cwd, "tracked.txt"), "initial target\n");
    const snapshot = await resolveReviewSnapshot(cwd, {});
    writeFileSync(join(cwd, "tracked.txt"), "changed target\n");

    await expect(materializeReviewWorkspace(snapshot)).rejects.toThrow(/target changed/i);
  });

  it("stages one frozen filesystem patch over the exact from commit", async () => {
    const from = git(cwd, "rev-parse", "HEAD");
    writeFileSync(join(cwd, "tracked.txt"), "committed\n");
    git(cwd, "commit", "-am", "intermediate");
    const to = git(cwd, "rev-parse", "HEAD");
    writeFileSync(join(cwd, "tracked.txt"), "reviewed\n");
    writeFileSync(join(cwd, "untracked.txt"), "also reviewed\n");
    const snapshot = await resolveReviewSnapshot(cwd, { workingTree: { from } });

    const workspace = await materializeReviewWorkspace(snapshot);

    expect(workspace.receipt).toMatchObject({
      status: "verified",
      fromCommit: from,
      toCommit: to,
      includeUncommittedChanges: true,
      expectedWorkspaceHead: from,
      observedWorkspaceHead: from,
      expectedDiffHash: snapshot.diffHash,
      observedDiffHash: snapshot.diffHash,
      changedPathCount: 2,
    });
    expect(git(workspace.cwd, "diff", "--cached", "--name-only", "HEAD").split("\n")).toEqual([
      "tracked.txt",
      "untracked.txt",
    ]);
    expect(readFileSync(join(workspace.cwd, "untracked.txt"), "utf8")).toBe("also reviewed\n");
    await workspace.cleanup();
  });

  it("preserves invalid UTF-8 bytes in a text patch", async () => {
    const expected = Buffer.from([
      0x70, 0x72, 0x65, 0x66, 0x69, 0x78, 0xff, 0x73, 0x75, 0x66, 0x66, 0x69, 0x78, 0x0a,
    ]);
    writeFileSync(join(cwd, "tracked.txt"), expected);
    const snapshot = await resolveReviewSnapshot(cwd, {});

    const workspace = await materializeReviewWorkspace(snapshot);
    try {
      expect(readFileSync(join(workspace.cwd, "tracked.txt"))).toEqual(expected);
      expect(workspace.receipt.observedDiffHash).toBe(snapshot.diffHash);
    } finally {
      await workspace.cleanup();
    }
  });

  it("checks out an exact committed after state without staged freeze data", async () => {
    const from = git(cwd, "rev-parse", "HEAD");
    writeFileSync(join(cwd, "tracked.txt"), "committed\n");
    git(cwd, "commit", "-am", "target");
    const to = git(cwd, "rev-parse", "HEAD");
    const snapshot = await resolveReviewSnapshot(cwd, { committed: { from, to } });

    const workspace = await materializeReviewWorkspace(snapshot);

    expect(workspace.receipt).toMatchObject({
      fromCommit: from,
      toCommit: to,
      includeUncommittedChanges: false,
      expectedWorkspaceHead: to,
      observedWorkspaceHead: to,
    });
    expect(git(workspace.cwd, "status", "--porcelain")).toBe("");
    expect(readFileSync(join(workspace.cwd, "tracked.txt"), "utf8")).toBe("committed\n");
    await workspace.cleanup();
  });

  it.each([
    ["filesystem", false],
    ["committed", true],
  ])(
    "saves a readable %s target diff beside the workspace with each path's start line",
    async (_kind, commit) => {
      const from = git(cwd, "rev-parse", "HEAD");
      writeFileSync(join(cwd, "tracked.txt"), "reviewed\n");
      writeFileSync(join(cwd, "added.txt"), "one\ntwo\n");
      writeFileSync(join(cwd, "image.bin"), Buffer.from([0x00, 0xff, 0x00, 0x01]));
      if (commit) {
        git(cwd, "add", ".");
        git(cwd, "commit", "-m", "target");
      }
      const snapshot = await resolveReviewSnapshot(
        cwd,
        commit ? { committed: { from, to: "HEAD" } } : {},
      );

      const workspace = await materializeReviewWorkspace(snapshot);
      try {
        const targetDiff = workspace.targetDiff;
        if (!targetDiff) throw new Error("Expected a saved target diff.");
        const lines = readFileSync(join(workspace.cwd, targetDiff.path), "utf8").split("\n");

        expect(lines.length - 1).toBe(targetDiff.lineCount);
        expect([...targetDiff.startLines.keys()].sort((a, b) => a.localeCompare(b))).toEqual([
          "added.txt",
          "image.bin",
          "tracked.txt",
        ]);
        for (const [path, line] of targetDiff.startLines) {
          expect(lines[line - 1]).toBe(`diff --git a/${path} b/${path}`);
        }
        expect(lines).toContain("+reviewed");
        expect(lines.some((line) => line.startsWith("Binary files "))).toBe(true);
        expect(lines).not.toContain("GIT binary patch");
        // The file is outside the worktree, so it never becomes Target Evidence.
        expect(git(workspace.cwd, "status", "--porcelain", "--untracked-files=all")).not.toContain(
          "target.diff",
        );
      } finally {
        await workspace.cleanup();
      }
    },
  );
});
