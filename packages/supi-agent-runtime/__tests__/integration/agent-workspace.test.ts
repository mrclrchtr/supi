import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deadPid, git, lockReasons, repositoryTemplate } from "@mrclrchtr/supi-test-utils/git";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AgentWorkspaceReleaseError,
  acquireWorktreeLease,
  createDisposableWorkspace,
  createLinkedWorktree,
  listAgentWorkspaces,
  removeAgentWorkspace,
  resolveWorktreeRoot,
  runDependencyBootstrap,
} from "../../src/workspace.ts";

// Every test spawns real Git processes.
vi.setConfig({ testTimeout: 20_000 });

function gitBuffer(cwd: string, ...args: string[]): Buffer {
  return execFileSync("git", args, { cwd, stdio: "pipe" });
}

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

const copyRepository = repositoryTemplate();

describe("Agent Workspaces", () => {
  let repo: string;
  let scratch: string;

  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "supi-aw-test-")));
    repo = join(scratch, "repo");
    mkdirSync(repo);
    copyRepository(repo);
  });

  afterEach(() => rmSync(scratch, { recursive: true, force: true }));

  function addLinkedWorktree(name: string): string {
    const path = join(scratch, name);
    git(repo, "worktree", "add", "--detach", path, "HEAD");
    return realpathSync(path);
  }

  describe("worktree root resolution", () => {
    it("resolves a subdirectory and a symlink alias to the same canonical root", async () => {
      const linked = addLinkedWorktree("linked");
      mkdirSync(join(linked, "nested"));
      symlinkSync(linked, join(scratch, "alias"));

      await expect(resolveWorktreeRoot(join(linked, "nested"))).resolves.toBe(linked);
      await expect(resolveWorktreeRoot(join(scratch, "alias", "nested"))).resolves.toBe(linked);
    });
  });

  describe("disposable workspaces", () => {
    it("stages a patch over the base commit, verifies it, and releases the workspace", async () => {
      const base = git(repo, "rev-parse", "HEAD");
      writeFileSync(join(repo, "tracked.txt"), "changed\n");
      const patch = gitBuffer(repo, "diff", "--binary", "HEAD");
      git(repo, "checkout", "--", "tracked.txt");

      const workspace = await createDisposableWorkspace({
        owner: "review",
        state: { repositoryRoot: repo, baseCommit: base, patch, expectedHash: sha256(patch) },
        readPatch: async (cwd) => gitBuffer(cwd, "diff", "--binary", "--cached", base),
      });

      expect(workspace.receipt).toEqual({
        baseCommit: base,
        observedHead: base,
        expectedHash: sha256(patch),
        observedHash: sha256(patch),
        patchApplied: true,
      });
      expect(readFileSync(join(workspace.cwd, "tracked.txt"), "utf8")).toBe("changed\n");
      expect(git(workspace.cwd, "diff", "--cached", "--name-only")).toBe("tracked.txt");
      expect(lockReasons(repo).get(workspace.cwd)).toMatch(
        new RegExp(`^supi-agent:review:[^;]+;pid=${process.pid};started=`),
      );

      await expect(workspace.release()).resolves.toBeUndefined();
      expect(existsSync(dirname(workspace.cwd))).toBe(false);
      expect(git(repo, "worktree", "list", "--porcelain")).not.toContain(workspace.cwd);
    });

    it("verifies a clean checkout through the caller's patch reader", async () => {
      const base = git(repo, "rev-parse", "HEAD");
      const expected = Buffer.from("caller evidence");

      const workspace = await createDisposableWorkspace({
        owner: "review",
        state: { repositoryRoot: repo, baseCommit: base, expectedHash: sha256(expected) },
        readPatch: async () => expected,
      });
      try {
        expect(workspace.receipt).toMatchObject({
          observedHash: sha256(expected),
          patchApplied: false,
        });
        expect(git(workspace.cwd, "status", "--porcelain")).toBe("");
      } finally {
        await workspace.release();
      }
    });

    it("rejects a patch whose hash does not match before creating a worktree", async () => {
      const base = git(repo, "rev-parse", "HEAD");
      const before = git(repo, "worktree", "list", "--porcelain");

      await expect(
        createDisposableWorkspace({
          owner: "review",
          state: {
            repositoryRoot: repo,
            baseCommit: base,
            patch: Buffer.from("anything"),
            expectedHash: "0".repeat(64),
          },
          readPatch: async () => Buffer.alloc(0),
        }),
      ).rejects.toMatchObject({ code: "patch-mismatch" });
      expect(git(repo, "worktree", "list", "--porcelain")).toBe(before);
    });

    it("rejects and removes a workspace whose re-read patch does not match", async () => {
      const base = git(repo, "rev-parse", "HEAD");
      const before = git(repo, "worktree", "list", "--porcelain");

      await expect(
        createDisposableWorkspace({
          owner: "review",
          state: { repositoryRoot: repo, baseCommit: base, expectedHash: "0".repeat(64) },
          readPatch: async () => Buffer.from("different"),
        }),
      ).rejects.toMatchObject({ code: "hash-mismatch" });
      expect(git(repo, "worktree", "list", "--porcelain")).toBe(before);
    });

    it("rejects and removes a workspace whose checkout is not exactly the base commit", async () => {
      // An abbreviated id checks out the right commit, but not the exact expected head.
      const base = git(repo, "rev-parse", "--short", "HEAD");
      const before = git(repo, "worktree", "list", "--porcelain");

      await expect(
        createDisposableWorkspace({
          owner: "review",
          state: { repositoryRoot: repo, baseCommit: base, expectedHash: sha256(Buffer.alloc(0)) },
          readPatch: async () => Buffer.alloc(0),
        }),
      ).rejects.toMatchObject({ code: "unexpected-head" });
      expect(git(repo, "worktree", "list", "--porcelain")).toBe(before);
    });
  });

  describe("a failed freeze whose workspace cannot be removed", () => {
    it("keeps the workspace and reports the original refusal with recovery facts", async () => {
      const base = git(repo, "rev-parse", "HEAD");
      let blocked = "";
      const failure = await createDisposableWorkspace({
        owner: "review",
        state: { repositoryRoot: repo, baseCommit: base, expectedHash: "0".repeat(64) },
        readPatch: async (cwd) => {
          // A read-only directory with content makes `git worktree remove` fail.
          blocked = join(cwd, "blocked");
          mkdirSync(blocked);
          writeFileSync(join(blocked, "file.txt"), "pinned\n");
          chmodSync(blocked, 0o555);
          return Buffer.from("different");
        },
      }).then(
        () => undefined,
        (error: unknown) => error,
      );
      const workspacePath = dirname(blocked);
      try {
        if (!(failure instanceof AgentWorkspaceReleaseError))
          throw new Error("Expected a release failure.");
        expect(failure.cause).toMatchObject({ code: "hash-mismatch" });
        expect(failure.failure.workspacePath).toBe(workspacePath);
        expect(existsSync(workspacePath)).toBe(true);

        // The reported command finishes the removal once the obstacle is gone.
        chmodSync(blocked, 0o755);
        execFileSync("sh", ["-c", failure.failure.recoveryCommand], { cwd: repo, stdio: "pipe" });
        expect(existsSync(dirname(workspacePath))).toBe(false);
        expect(git(repo, "worktree", "list", "--porcelain")).not.toContain(workspacePath);
      } finally {
        if (existsSync(blocked)) chmodSync(blocked, 0o755);
        rmSync(dirname(workspacePath), { recursive: true, force: true });
      }
    });
  });

  describe("leases", () => {
    it("locks a linked worktree for its owner and releases it again", async () => {
      const linked = addLinkedWorktree("linked");
      writeFileSync(join(linked, "work.txt"), "kept\n");

      const lease = await acquireWorktreeLease({ cwd: linked, owner: "delegation" });
      expect(lease.root).toBe(linked);
      expect(lockReasons(repo).get(linked)).toMatch(
        new RegExp(`^supi-agent:delegation:[^;]+;pid=${process.pid};started=`),
      );

      await lease.release();
      expect(lockReasons(repo).has(linked)).toBe(false);
      expect(readFileSync(join(linked, "work.txt"), "utf8")).toBe("kept\n");
      // Once released, the worktree is available to the next lease.
      const next = await acquireWorktreeLease({ cwd: linked, owner: "delegation" });
      await next.release();
    });

    it("leaves no lock when it is aborted while Git writes the lock", async () => {
      const linked = addLinkedWorktree("linked");
      // A Git wrapper that keeps running after `worktree lock` wrote the lock.
      const bin = join(scratch, "bin");
      mkdirSync(bin);
      const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
      writeFileSync(
        join(bin, "git"),
        `#!/bin/sh\n"${realGit}" "$@"\nstatus=$?\n[ "$1 $2" = "worktree lock" ] && sleep 1\nexit $status\n`,
        { mode: 0o755 },
      );
      vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);
      const controller = new AbortController();
      try {
        const acquiring = acquireWorktreeLease({
          cwd: linked,
          owner: "delegation",
          signal: controller.signal,
        });
        const settled = acquiring.then(
          () => "resolved",
          () => "rejected",
        );
        await vi.waitFor(() => expect(lockReasons(repo).has(linked)).toBe(true));
        controller.abort();

        await expect(settled).resolves.toBe("rejected");
      } finally {
        vi.unstubAllEnvs();
      }
      expect(lockReasons(repo).has(linked)).toBe(false);
    });

    it("refuses the main worktree", async () => {
      await expect(acquireWorktreeLease({ cwd: repo, owner: "delegation" })).rejects.toMatchObject({
        code: "main-worktree",
      });
    });

    it.each([
      ["a foreign lock", () => "held by a human", "locked-foreign"],
      [
        "a live SuPi lock",
        () => `supi-agent:review:other;pid=${process.pid};started=2026-01-01T00:00:00.000Z`,
        "locked-active",
      ],
      [
        "an orphaned SuPi lock",
        () => `supi-agent:delegation:other;pid=${deadPid()};started=2026-01-01T00:00:00.000Z`,
        "locked-orphaned",
      ],
      [
        "an orphaned legacy Review lock",
        () => `supi-review:other;pid=${deadPid()};started=2026-01-01T00:00:00.000Z`,
        "locked-orphaned",
      ],
    ])("rejects %s and keeps it", async (_name, reason, code) => {
      const linked = addLinkedWorktree("linked");
      const heldBy = reason();
      git(repo, "worktree", "lock", "--reason", heldBy, linked);

      await expect(
        acquireWorktreeLease({ cwd: linked, owner: "delegation" }),
      ).rejects.toMatchObject({ code, heldBy });
      expect(lockReasons(repo).get(linked)).toBe(heldBy);
    });
  });

  describe("inventory and cleanup", () => {
    it("lists only SuPi-marked worktrees with their owner status", async () => {
      const live = addLinkedWorktree("live");
      const orphan = addLinkedWorktree("orphan");
      const legacy = addLinkedWorktree("legacy");
      const foreign = addLinkedWorktree("foreign");
      addLinkedWorktree("unlocked");
      const lease = await acquireWorktreeLease({ cwd: live, owner: "delegation" });
      git(
        repo,
        "worktree",
        "lock",
        "--reason",
        `supi-agent:delegation:x;pid=${deadPid()};started=t`,
        orphan,
      );
      git(repo, "worktree", "lock", "--reason", `supi-review:x;pid=${deadPid()};started=t`, legacy);
      git(repo, "worktree", "lock", "--reason", "not SuPi", foreign);

      const entries = await listAgentWorkspaces(repo);

      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: live, owner: "delegation", ownerStatus: "active" }),
          expect.objectContaining({ path: orphan, owner: "delegation", ownerStatus: "absent" }),
          expect.objectContaining({ path: legacy, owner: "review", ownerStatus: "absent" }),
        ]),
      );
      expect(entries).toHaveLength(3);
      await lease.release();
    });

    it("removes a disposable workspace but only unlocks a caller-provided worktree", async () => {
      const base = git(repo, "rev-parse", "HEAD");
      const empty = Buffer.alloc(0);
      const disposable = await createDisposableWorkspace({
        owner: "review",
        state: { repositoryRoot: repo, baseCommit: base, expectedHash: sha256(empty) },
        readPatch: async () => empty,
      });
      const linked = addLinkedWorktree("linked");
      await acquireWorktreeLease({ cwd: linked, owner: "delegation" });

      await expect(removeAgentWorkspace(repo, disposable.cwd)).resolves.toEqual({
        path: disposable.cwd,
        outcome: "removed",
      });
      await expect(removeAgentWorkspace(repo, linked)).resolves.toEqual({
        path: linked,
        outcome: "unlocked",
      });

      expect(existsSync(dirname(disposable.cwd))).toBe(false);
      expect(existsSync(linked)).toBe(true);
      expect(await listAgentWorkspaces(repo)).toEqual([]);
    });

    it("removes a disposable workspace created under a different temporary directory", async () => {
      const otherTemp = join(scratch, "other-tmp");
      mkdirSync(otherTemp);
      const empty = Buffer.alloc(0);
      vi.stubEnv("TMPDIR", otherTemp);
      const disposable = await createDisposableWorkspace({
        owner: "review",
        state: {
          repositoryRoot: repo,
          baseCommit: git(repo, "rev-parse", "HEAD"),
          expectedHash: sha256(empty),
        },
        readPatch: async () => empty,
      }).finally(() => vi.unstubAllEnvs());

      expect(await listAgentWorkspaces(repo)).toEqual([
        expect.objectContaining({ path: disposable.cwd, disposable: true }),
      ]);
      await expect(removeAgentWorkspace(repo, disposable.cwd)).resolves.toEqual({
        path: disposable.cwd,
        outcome: "removed",
      });
      expect(existsSync(disposable.parentDirectory)).toBe(false);
    });

    it("removes a legacy Review workspace", async () => {
      mkdirSync(join(scratch, "supi-review-workspace-x"));
      const legacy = addLinkedWorktree("supi-review-workspace-x/workspace");
      git(repo, "worktree", "lock", "--reason", `supi-review:x;pid=${deadPid()};started=t`, legacy);

      await expect(removeAgentWorkspace(repo, legacy)).resolves.toEqual({
        path: legacy,
        outcome: "removed",
      });
      expect(existsSync(dirname(legacy))).toBe(false);
    });

    it.each([
      ["a disposable marker", `supi-agent:delegation:x;pid=${deadPid()};started=t;disposable`],
      ["a legacy Review marker", `supi-review:x;pid=${deadPid()};started=t`],
    ])("only unlocks a normal linked worktree with %s", async (_name, reason) => {
      const linked = addLinkedWorktree("linked");
      git(repo, "worktree", "lock", "--reason", reason, linked);

      expect(await listAgentWorkspaces(repo)).toEqual([
        expect.objectContaining({ path: linked, disposable: false }),
      ]);
      await expect(removeAgentWorkspace(repo, linked)).resolves.toEqual({
        path: linked,
        outcome: "unlocked",
      });
      expect(existsSync(linked)).toBe(true);
      expect(lockReasons(repo).has(linked)).toBe(false);
    });

    it("refuses a worktree that is not SuPi-marked", async () => {
      const linked = addLinkedWorktree("linked");

      await expect(removeAgentWorkspace(repo, linked)).resolves.toEqual({
        path: linked,
        outcome: "failed",
        reason: "not-marked",
      });
      expect(existsSync(linked)).toBe(true);
    });
  });

  describe("created linked worktrees", () => {
    const branchTip = (branch: string) => git(repo, "rev-parse", `refs/heads/${branch}`);
    const branches = () => git(repo, "branch", "--format=%(refname:short)").split("\n");

    it("creates a locked worktree on a new branch without upstream and keeps it after release", async () => {
      const base = git(repo, "rev-parse", "HEAD");
      const path = join(scratch, "created");

      const workspace = await createLinkedWorktree({
        repositoryRoot: repo,
        baseCommit: base,
        branch: "supi/task-1",
        path,
        owner: "delegation",
      });

      expect(workspace.root).toBe(realpathSync(path));
      expect(git(workspace.root, "branch", "--show-current")).toBe("supi/task-1");
      expect(branchTip("supi/task-1")).toBe(base);
      // `--get-regexp` exits 1 without a match; `--list` always succeeds.
      expect(git(repo, "config", "--list")).not.toContain("branch.supi/task-1.");
      expect(lockReasons(repo).get(workspace.root)).toMatch(
        new RegExp(`^supi-agent:delegation:[^;]+;pid=${process.pid};started=[^;]+$`),
      );

      await workspace.lease.release();
      expect(lockReasons(repo).has(workspace.root)).toBe(false);
      expect(existsSync(join(workspace.root, "tracked.txt"))).toBe(true);
      // Cleanup of an orphaned owner would only unlock it: it is not disposable.
      expect(await listAgentWorkspaces(repo)).toEqual([]);
    });

    it("refuses an existing branch, an existing path, and an invalid name before creating anything", async () => {
      const base = git(repo, "rev-parse", "HEAD");
      git(repo, "branch", "taken");
      mkdirSync(join(scratch, "occupied"));
      const before = git(repo, "worktree", "list", "--porcelain");
      const create = (branch: string, name: string) =>
        createLinkedWorktree({
          repositoryRoot: repo,
          baseCommit: base,
          branch,
          path: join(scratch, name),
          owner: "delegation",
        });

      await expect(create("taken", "fresh")).rejects.toMatchObject({ code: "branch-exists" });
      await expect(create("new", "occupied")).rejects.toMatchObject({ code: "path-exists" });
      await expect(create("bad..name", "fresh")).rejects.toMatchObject({
        code: "invalid-branch",
      });
      expect(git(repo, "worktree", "list", "--porcelain")).toBe(before);
      expect(branches()).not.toContain("new");
    });

    it("creates several worktrees of one repository concurrently", async () => {
      const base = git(repo, "rev-parse", "HEAD");
      const created = await Promise.all(
        [1, 2, 3, 4].map((index) =>
          createLinkedWorktree({
            repositoryRoot: repo,
            baseCommit: base,
            branch: `supi/parallel-${index}`,
            path: join(scratch, `parallel-${index}`),
            owner: "delegation",
          }),
        ),
      );
      expect(new Set(created.map((workspace) => workspace.root)).size).toBe(4);
      for (const workspace of created) {
        expect(lockReasons(repo).get(workspace.root)).toMatch(/^supi-agent:delegation:/);
      }
    });

    it("discards the worktree and its unmoved branch, but keeps a branch with commits", async () => {
      const base = git(repo, "rev-parse", "HEAD");
      const create = (name: string) =>
        createLinkedWorktree({
          repositoryRoot: repo,
          baseCommit: base,
          branch: name,
          path: join(scratch, name),
          owner: "delegation",
        });
      const untouched = await create("untouched");
      const worked = await create("worked");
      git(worked.root, "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "work");

      await untouched.discard();
      await worked.discard();

      expect(existsSync(untouched.root) || existsSync(worked.root)).toBe(false);
      expect(branches()).not.toContain("untouched");
      expect(branches()).toContain("worked");
    });

    it("removes a worktree whose post-checkout hook fails", async () => {
      const base = git(repo, "rev-parse", "HEAD");
      const hooks = join(scratch, "hooks");
      mkdirSync(hooks);
      writeFileSync(join(hooks, "post-checkout"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      git(repo, "config", "core.hooksPath", hooks);
      const path = join(scratch, "hooked");

      await expect(
        createLinkedWorktree({
          repositoryRoot: repo,
          baseCommit: base,
          branch: "hooked",
          path,
          owner: "delegation",
        }),
      ).rejects.toThrow();
      expect(existsSync(path)).toBe(false);
      expect(branches()).not.toContain("hooked");
    });
  });

  describe("Dependency Bootstrap", () => {
    function expectExited(pid: number) {
      if (process.platform !== "linux") {
        expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
        return;
      }
      // A container's PID 1 may not have reaped the orphan yet.
      let status: string;
      try {
        status = readFileSync(`/proc/${pid}/status`, "utf8");
      } catch (error) {
        expect(error).toMatchObject({ code: "ENOENT" });
        return;
      }
      expect(status).toMatch(/^State:\s+Z/m);
    }

    it("resolves when the command succeeds and rejects when it fails", async () => {
      await expect(
        runDependencyBootstrap(scratch, `"${process.execPath}" -e "process.exit(0)"`),
      ).resolves.toBeUndefined();
      await expect(
        runDependencyBootstrap(scratch, `"${process.execPath}" -e "process.exit(1)"`),
      ).rejects.toThrow("Dependency Bootstrap failed.");
    });

    it("reports a spawn failure when the working directory is missing", async () => {
      await expect(runDependencyBootstrap(join(scratch, "missing"), "exit 0")).rejects.toThrow(
        "Dependency Bootstrap failed.",
      );
    });

    it.skipIf(process.platform === "win32")(
      "stops the detached bootstrap when its owner receives Ctrl+C",
      async () => {
        const moduleUrl = new URL("../../src/workspace/bootstrap.ts", import.meta.url);
        const owner = spawn(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `
        import { runDependencyBootstrap } from ${JSON.stringify(moduleUrl.href)};
        await runDependencyBootstrap(process.cwd(), 'echo $$ > ready; exec sleep 15');
      `,
          ],
          { cwd: scratch, stdio: "ignore" },
        );
        const closed = once(owner, "close");
        let pid: number | undefined;
        try {
          const ready = join(scratch, "ready");
          await vi.waitFor(() => expect(readFileSync(ready, "utf8")).toMatch(/^\d+\s*$/), {
            timeout: 5000,
          });
          pid = Number(readFileSync(ready, "utf8"));
          process.kill(pid, 0);
          owner.kill("SIGINT");
          expect(await closed).toEqual([null, "SIGINT"]);
          const worker = pid;
          await vi.waitFor(() => expectExited(worker));
          pid = undefined;
        } finally {
          owner.kill();
          if (pid) {
            try {
              process.kill(pid, "SIGKILL");
            } catch {
              /* Already gone. */
            }
          }
          await closed;
        }
      },
    );

    it("stops a running descendant before rejecting cancellation", async () => {
      writeFileSync(
        join(scratch, "parent.cjs"),
        `require('node:child_process').spawn(process.execPath, ['worker.cjs'], { stdio: 'ignore' });`,
      );
      writeFileSync(
        join(scratch, "worker.cjs"),
        `process.on('SIGTERM', () => {});
         setTimeout(() => {}, 10000);
         require('node:fs').writeFileSync('ready', String(process.pid));`,
      );
      const controller = new AbortController();
      const run = runDependencyBootstrap(
        scratch,
        `"${process.execPath}" parent.cjs`,
        controller.signal,
      );
      const ready = join(scratch, "ready");
      try {
        await vi.waitFor(() => expect(readFileSync(ready, "utf8")).toMatch(/^\d+$/), {
          timeout: 5000,
        });
        const pid = Number(readFileSync(ready, "utf8"));
        process.kill(pid, 0);
        controller.abort();
        await expect(run).rejects.toThrow("Dependency Bootstrap failed.");

        expectExited(pid);
      } finally {
        controller.abort();
        await run.catch(() => {});
      }
    });
  });
});
