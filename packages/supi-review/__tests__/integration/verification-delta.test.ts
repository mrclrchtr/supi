import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useRepositoryTemplate } from "@mrclrchtr/supi-test-utils/git";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { ReviewCriteriaIdentity } from "../../src/criteria-types.ts";
import { resolveReviewSnapshot } from "../../src/git.ts";
import type { ReviewTaskAssignment } from "../../src/tool/review_run/checkpoint-types.ts";
import { buildVerificationDelta } from "../../src/tool/review_run/verification-delta.ts";
import { materializeReviewWorkspace } from "../../src/workspace/review-workspace.ts";
import { git } from "../helpers/git.ts";

const initialize = useRepositoryTemplate((cwd) => {
  git(cwd, "init");
  git(cwd, "config", "user.email", "test@example.com");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "config", "core.hooksPath", "/dev/null");
  writeFileSync(join(cwd, ".gitignore"), "ignored.txt\n");
  writeFileSync(join(cwd, "caller"), "original\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "A");
  writeFileSync(join(cwd, "callee"), "changed before review\n");
  git(cwd, "add", "callee");
  git(cwd, "commit", "-m", "B");
});

let cwd: string;
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "verification-delta-"));
  initialize(cwd);
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

const criteria: ReviewCriteriaIdentity = {
  files: [],
  packaged: [],
  instructionFiles: { indexed: [], deleted: [] },
};

async function previous() {
  const snapshot = await resolveReviewSnapshot(cwd, { committed: { from: "HEAD^" } });
  const assignment: ReviewTaskAssignment = {
    task: { id: "spec", mode: "change", instructions: "Check quantities." },
    repositoryRoot: snapshot.repositoryRoot,
    requestedTarget: snapshot.requestedTarget,
    resolvedTarget: snapshot.target,
    scope: {},
    criteriaDigest: "a".repeat(64),
  };
  return {
    assignment,
    criteriaIdentity: criteria,
    round: {
      target: snapshot.target,
      diffHash: snapshot.diffHash,
      matchesCommit: true,
      lastFullCheckpointId: "full-B",
    },
  };
}

it("keeps the integration change and criteria visible while focusing on the frozen fixes", async () => {
  const predecessor = await previous();
  const { assignment } = predecessor;
  writeFileSync(join(cwd, "staged"), "staged\n");
  git(cwd, "add", "staged");
  writeFileSync(join(cwd, "caller"), "unstaged\n");
  writeFileSync(join(cwd, "new"), "untracked\n");
  writeFileSync(join(cwd, "ignored.txt"), "not evidence\n");
  const snapshot = await resolveReviewSnapshot(cwd, { workingTree: { from: "HEAD^" } });
  const workspace = await materializeReviewWorkspace(snapshot);
  try {
    writeFileSync(join(cwd, "caller"), "original\n");
    writeFileSync(join(cwd, "later"), "later\n");
    git(cwd, "add", ".");
    git(cwd, "commit", "-m", "unrelated caller changes");
    const result = await buildVerificationDelta({
      predecessor,
      assignment,
      snapshot,
      workspace,
      criteriaIdentity: { ...criteria, packaged: [{ path: "spec.md", sha256: "b".repeat(64) }] },
    });
    expect(result.kind).toBe("ready");
    if (result.kind !== "ready") throw new Error(result.reason);
    expect(result.integration.target.fromCommit).toBe(assignment.resolvedTarget.fromCommit);
    expect(result.integration.changes.map(({ path }) => path)).toEqual([
      "callee",
      "caller",
      "new",
      "staged",
    ]);
    expect(result.delta.fromCommit).toBe(predecessor.round.target.toCommit);
    expect(result.delta.changes.map(({ path }) => path)).toEqual(["caller", "new", "staged"]);
    expect(result.criteriaChanges).toMatchObject([
      { kind: "packaged-criteria", path: "spec.md", status: "added" },
    ]);
  } finally {
    await workspace.release();
  }
});

it("uses the direct predecessor, not the original after commit, and rejects unverifiable history", async () => {
  const first = await previous();
  const base = first.assignment.resolvedTarget.fromCommit!;
  writeFileSync(join(cwd, "caller"), "first fix\n");
  git(cwd, "commit", "-am", "C");
  const prior = await resolveReviewSnapshot(cwd, { workingTree: { from: base } });
  const round = { ...first.round, target: prior.target, diffHash: prior.diffHash };
  const predecessor = { ...first, round };
  writeFileSync(join(cwd, "callee"), "second fix\n");
  git(cwd, "commit", "-am", "D");
  const snapshot = await resolveReviewSnapshot(cwd, { committed: { from: base } });
  const workspace = await materializeReviewWorkspace(snapshot);
  try {
    const input = {
      predecessor,
      assignment: first.assignment,
      snapshot,
      workspace,
      criteriaIdentity: criteria,
    };
    expect(await buildVerificationDelta(input)).toMatchObject({
      kind: "ready",
      delta: { fromCommit: prior.target.toCommit, changes: [{ path: "callee" }] },
    });
    const missing = {
      ...first,
      round: { ...round, target: { ...prior.target, toCommit: "f".repeat(40) } },
    };
    expect(await buildVerificationDelta({ ...input, predecessor: missing })).toMatchObject({
      kind: "unavailable",
      reason: expect.stringMatching(/reviewed tip.*restore.*retry/i),
    });
    const legacy = { assignment: first.assignment, criteriaIdentity: criteria };
    for (const candidate of [
      legacy,
      { ...first, round: { ...round, matchesCommit: false } },
      { ...first, round: { ...round, diffHash: "0".repeat(64) } },
    ]) {
      expect(await buildVerificationDelta({ ...input, predecessor: candidate })).toMatchObject({
        kind: "unavailable",
      });
    }
  } finally {
    await workspace.release();
  }
});

it("focuses a clean same-parent amendment on the correction, not the integration", async () => {
  const predecessor = await previous();
  const { assignment } = predecessor;
  writeFileSync(join(cwd, "caller"), "corrected\n");
  git(cwd, "commit", "--amend", "-am", "C");
  const snapshot = await resolveReviewSnapshot(cwd, { committed: { from: "HEAD^" } });
  const workspace = await materializeReviewWorkspace(snapshot);
  try {
    const input = { predecessor, assignment, snapshot, workspace, criteriaIdentity: criteria };
    expect(await buildVerificationDelta(input)).toMatchObject({
      kind: "ready",
      sameParent: true,
      integration: { changes: [{ path: "callee" }, { path: "caller" }] },
      delta: { fromCommit: predecessor.round.target.toCommit, changes: [{ path: "caller" }] },
    });
    for (const candidate of [
      {
        ...input,
        criteriaIdentity: { ...criteria, packaged: [{ path: "spec.md", sha256: "b".repeat(64) }] },
      },
      {
        ...input,
        predecessor: { ...predecessor, round: { ...predecessor.round, diffHash: "0".repeat(64) } },
      },
      {
        ...input,
        predecessor: { ...predecessor, round: { ...predecessor.round, matchesCommit: false } },
      },
    ]) {
      expect((await buildVerificationDelta(candidate)).kind).toBe("unavailable");
    }
  } finally {
    await workspace.release();
  }
});

it.each(["message only", "rebase", "merge"])("does not verify a %s rewrite", async (kind) => {
  const predecessor = await previous();
  const { assignment } = predecessor;
  const from = predecessor.round.target.fromCommit!;
  git(cwd, "commit", "--amend", "-m", "rewritten B");
  if (kind !== "message only") {
    const sibling = git(cwd, "rev-parse", "HEAD").trim();
    git(cwd, "checkout", "--detach", from);
    writeFileSync(join(cwd, "caller"), "changed base\n");
    git(cwd, "commit", "-am", "new base");
    if (kind === "merge") git(cwd, "merge", "--no-edit", sibling);
    else git(cwd, "cherry-pick", sibling);
  }
  const snapshot = await resolveReviewSnapshot(cwd, { committed: { from } });
  const workspace = await materializeReviewWorkspace(snapshot);
  try {
    const result = await buildVerificationDelta({
      predecessor,
      assignment,
      snapshot,
      workspace,
      criteriaIdentity: criteria,
    });
    expect(result.kind).toBe("unavailable");
    if (kind === "message only")
      expect(result).toMatchObject({
        reason: expect.stringMatching(/no code changes.*verdict.*not/i),
      });
  } finally {
    await workspace.release();
  }
});

it("rejects verification when a rewrite drops the predecessor even if its patch survives", async () => {
  const predecessor = await previous();
  const { assignment } = predecessor;
  git(cwd, "commit", "--amend", "-m", "rewritten B");
  writeFileSync(join(cwd, "caller"), "fix on rewritten history\n");
  const snapshot = await resolveReviewSnapshot(cwd, { workingTree: { from: "HEAD^" } });
  const workspace = await materializeReviewWorkspace(snapshot);
  try {
    const result = await buildVerificationDelta({
      predecessor,
      assignment,
      snapshot,
      workspace,
      criteriaIdentity: criteria,
    });
    expect(result.kind).toBe("unavailable");
  } finally {
    await workspace.release();
  }
});

it("does not narrow a different assignment, repository, base, mode or mismatched freeze", async () => {
  const predecessor = await previous();
  const { assignment } = predecessor;
  writeFileSync(join(cwd, "caller"), "fix\n");
  const snapshot = await resolveReviewSnapshot(cwd, { workingTree: { from: "HEAD^" } });
  const workspace = await materializeReviewWorkspace(snapshot);
  try {
    const input = { predecessor, assignment, snapshot, workspace, criteriaIdentity: criteria };
    const state = { ...assignment, task: { ...assignment.task, mode: "state" as const } };
    for (const candidate of [
      { ...input, assignment: { ...assignment, sharedContext: "Different requirements" } },
      { ...input, assignment: state, predecessor: { ...predecessor, assignment: state } },
      { ...input, snapshot: { ...snapshot, repositoryRoot: workspace.cwd } },
      {
        ...input,
        snapshot: {
          ...snapshot,
          target: { ...snapshot.target, fromCommit: snapshot.target.toCommit },
        },
      },
      { ...input, snapshot: { ...snapshot, diffHash: "0".repeat(64) } },
      { ...input, snapshot: { ...snapshot, changes: [] } },
    ]) {
      expect((await buildVerificationDelta(candidate)).kind).toBe("unavailable");
    }
  } finally {
    await workspace.release();
  }
});

it("does not turn a lost workspace into an assessment decision", async () => {
  const predecessor = await previous();
  const snapshot = await resolveReviewSnapshot(cwd, predecessor.assignment.requestedTarget);
  const workspace = await materializeReviewWorkspace(snapshot);
  const build = () =>
    buildVerificationDelta({
      predecessor,
      assignment: predecessor.assignment,
      snapshot,
      workspace,
      criteriaIdentity: criteria,
    });
  const link = join(workspace.cwd, ".git");
  try {
    renameSync(link, `${link}.hidden`);
    await expect(build()).rejects.toMatchObject({ code: 128 });
  } finally {
    renameSync(`${link}.hidden`, link);
    await workspace.release();
  }
  await expect(build()).rejects.toMatchObject({ code: "ENOENT" });
});
