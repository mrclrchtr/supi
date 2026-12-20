import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { supiProjectTrustFor } from "@mrclrchtr/supi-core/config";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskCriteria } from "../../src/target/criteria.ts";
import {
  buildReviewCriteriaIdentity,
  diffReviewCriteria,
} from "../../src/target/criteria-changes.ts";
import type { ReviewInstructionFiles } from "../../src/target/instruction-files.ts";
import { reviewCriteriaDigest } from "../../src/tool/review_run/checkpoint.ts";
import type { ReviewTaskContinuation } from "../../src/tool/review_run/checkpoint-types.ts";
import { validateStoredCriteriaIdentity } from "../../src/tool/review_run/criteria-identity-record.ts";
import {
  resolveContinuationCriteria,
  resolvePreparedCriteria,
} from "../../src/tool/review_run/workflow-continuation.ts";
import type { ReviewSnapshot, ReviewTask } from "../../src/types.ts";

const cleanupWarning = {
  workspacePath: "/tmp/review-workspace",
  message: "Review Workspace cleanup failed; completed review findings remain valid.",
  recoveryCommand: "git worktree remove --force '/tmp/review-workspace'",
};

const stateTask: ReviewTask = {
  id: "state",
  mode: "state",
  instructions: "Review the state.",
  sources: [{ path: "rules.md" }],
};
const changeTask: ReviewTask = {
  id: "change",
  mode: "change",
  instructions: "Review the change.",
  sources: [{ path: "rules.md" }],
};
const criteria: TaskCriteria = {
  packaged: [],
  files: [
    {
      path: "rules.md",
      selections: [null],
      hash: "a".repeat(64),
      excerpts: [{ headingPath: [], text: "Require labels." }],
    },
  ],
  changed: [],
};
const baseFiles: ReviewInstructionFiles = {
  root: {
    path: "CLAUDE.md",
    sha256: "b".repeat(64),
    lines: 1,
    bytes: 6,
    content: "Root\n",
    changeStatus: "M",
  },
  indexed: [
    {
      path: "src/CLAUDE.md",
      sha256: "c".repeat(64),
      lines: 1,
      changeStatus: "M",
      coveredChangedPaths: 1,
      coveredScopePaths: ["src"],
    },
    {
      path: "other/CLAUDE.md",
      sha256: "d".repeat(64),
      lines: 1,
      changeStatus: "A",
      coveredChangedPaths: 2,
      coveredScopePaths: [],
    },
  ],
  deleted: [{ path: "old/CLAUDE.md" }],
};
const equivalentFiles: ReviewInstructionFiles = {
  root: { ...baseFiles.root!, changeStatus: "D" },
  indexed: [
    {
      ...baseFiles.indexed[0]!,
      changeStatus: "A",
      coveredChangedPaths: 9,
    },
    {
      ...baseFiles.indexed[1]!,
      sha256: "e".repeat(64),
      lines: 4,
      changeStatus: "D",
      coveredChangedPaths: 5,
    },
  ],
  deleted: [],
};

const snapshot: ReviewSnapshot = {
  repositoryRoot: "/repo",
  requestedTarget: {},
  target: { toCommit: "a".repeat(40), includeUncommittedChanges: true },
  title: "Current filesystem",
  changes: [],
  diffHash: "b".repeat(64),
  stats: { files: 0, additions: 0, deletions: 0 },
};

function withPredecessor(
  task: Omit<ReviewTaskContinuation, "predecessor">,
): ReviewTaskContinuation {
  return {
    ...task,
    predecessor: {
      version: 2,
      checkpointId: task.parentCheckpointId,
      conversationId: task.conversationId,
      taskId: task.assignment.task.id,
      parentCheckpointId: null,
      ...task.baseContext,
      runStatus: "completed",
      assignment: task.assignment,
      criteriaIdentity: task.criteriaIdentity,
      result: {
        summary: "Reviewed",
        findings: [],
        findingReferences: [],
        nextFindingNumber: 1,
        obligations: [],
        criteriaCoverage: { status: "complete" },
        verdict: "pass",
      },
    },
  };
}

function continuationFor(
  task: ReviewTask,
  taskCriteria: TaskCriteria | undefined,
  instructionFiles: ReviewInstructionFiles,
) {
  const taskContinuation = withPredecessor({
    conversationId: "review-conversation",
    parentCheckpointId: "checkpoint",
    baseContext: { entries: [], leafId: null },
    assignment: {
      task,
      scope: {},
      repositoryRoot: "/repo",
      requestedTarget: {},
      resolvedTarget: snapshot.target,
      criteriaDigest: "0".repeat(64),
    },
    criteriaIdentity: buildReviewCriteriaIdentity(task, taskCriteria, instructionFiles),
    reconciliationTargets: [],
    nextFindingNumber: 1,
  });
  return {
    repositoryRoot: "/repo",
    tasks: new Map([[task.id, taskContinuation]]),
  };
}

let temp: string | undefined;
afterEach(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
  temp = undefined;
});

describe("Review Criteria continuation digest", () => {
  it("ignores change-only instruction facts for a state task", () => {
    expect(reviewCriteriaDigest(stateTask, criteria, baseFiles)).toBe(
      reviewCriteriaDigest(stateTask, criteria, equivalentFiles),
    );
    expect(reviewCriteriaDigest(changeTask, criteria, baseFiles)).not.toBe(
      reviewCriteriaDigest(changeTask, criteria, equivalentFiles),
    );
  });

  it("changes the state digest when a scope instruction file changes", () => {
    const changed = {
      ...baseFiles,
      indexed: baseFiles.indexed.map((file, index) =>
        index === 0 ? { ...file, sha256: "f".repeat(64) } : file,
      ),
    };
    expect(reviewCriteriaDigest(stateTask, criteria, baseFiles)).not.toBe(
      reviewCriteriaDigest(stateTask, criteria, changed),
    );
  });
});

describe("Review Criteria follow-up changes", () => {
  it("reports current criteria differences instead of rejecting changed criteria", async () => {
    const changedCriteria: TaskCriteria = {
      ...criteria,
      files: [
        {
          path: "rules.md",
          selections: [null],
          hash: "1".repeat(64),
          excerpts: [{ headingPath: [], text: "Require raw output." }],
        },
      ],
    };
    const cleanup = vi.fn().mockResolvedValue(undefined);
    const outcome = await resolveContinuationCriteria({
      continuation: continuationFor(stateTask, criteria, baseFiles),
      review: { tasks: [stateTask] },
      selection: {
        criteria: new Map([["state", changedCriteria]]),
        instructionFiles: baseFiles,
      },
      workspace: { cleanup },
      computeDigests: true,
    });

    expect(cleanup).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ kind: "ready" });
    if (outcome.kind !== "ready") return;
    expect(outcome.criteriaChanges?.get("state")).toEqual([
      expect.objectContaining({
        kind: "criteria-file",
        path: "rules.md",
        status: "changed",
        previousSha256: criteria.files[0]?.hash,
        currentSha256: changedCriteria.files[0]?.hash,
      }),
    ]);
    expect(outcome.criteriaIdentities.get("state")).toMatchObject({
      files: [{ path: "rules.md", sha256: "1".repeat(64) }],
    });
  });

  it("compares only the effective per-task instruction view", () => {
    const previousState = buildReviewCriteriaIdentity(stateTask, criteria, baseFiles);
    const currentState = buildReviewCriteriaIdentity(stateTask, criteria, equivalentFiles);
    expect(diffReviewCriteria(previousState, currentState)).toEqual([]);

    const previousChange = buildReviewCriteriaIdentity(changeTask, criteria, baseFiles);
    const currentChange = buildReviewCriteriaIdentity(changeTask, criteria, equivalentFiles);
    expect(diffReviewCriteria(previousChange, currentChange)).toEqual([
      expect.objectContaining({
        kind: "instruction-file",
        path: "old/CLAUDE.md",
        status: "added",
      }),
      expect.objectContaining({
        kind: "instruction-file",
        path: "other/CLAUDE.md",
        status: "changed",
      }),
    ]);
  });

  it("reports instruction-file deletion transitions once and keeps state target changes out", () => {
    const active = {
      indexed: [
        {
          path: "pkg/CLAUDE.md",
          sha256: "1".repeat(64),
          lines: 3,
          coveredChangedPaths: 1,
          coveredScopePaths: ["src"],
        },
      ],
      deleted: [],
    };
    const deleted = { indexed: [], deleted: [{ path: "pkg/CLAUDE.md" }] };
    const beforeActive = buildReviewCriteriaIdentity(changeTask, undefined, active);
    const afterDeleted = buildReviewCriteriaIdentity(changeTask, undefined, deleted);
    expect(diffReviewCriteria(beforeActive, afterDeleted)).toEqual([
      {
        kind: "instruction-file",
        path: "pkg/CLAUDE.md",
        status: "removed",
        previousSha256: "1".repeat(64),
        previousLines: 3,
      },
    ]);
    expect(diffReviewCriteria(afterDeleted, beforeActive)).toEqual([
      {
        kind: "instruction-file",
        path: "pkg/CLAUDE.md",
        status: "added",
        currentSha256: "1".repeat(64),
        currentLines: 3,
      },
    ]);

    const none = buildReviewCriteriaIdentity(changeTask, undefined, {
      indexed: [],
      deleted: [],
    });
    expect(diffReviewCriteria(none, afterDeleted)).toEqual([
      { kind: "instruction-file", path: "pkg/CLAUDE.md", status: "removed" },
    ]);
    expect(diffReviewCriteria(afterDeleted, none)).toEqual([
      { kind: "instruction-file", path: "pkg/CLAUDE.md", status: "added" },
    ]);
    expect(diffReviewCriteria(afterDeleted, afterDeleted)).toEqual([]);

    expect(
      diffReviewCriteria(
        buildReviewCriteriaIdentity(stateTask, undefined, active),
        buildReviewCriteriaIdentity(stateTask, undefined, {
          ...active,
          deleted: [{ path: "old/AGENTS.md" }],
        }),
      ),
    ).toEqual([]);
  });

  it("round-trips saved criteria identities that exceed former read-only limits", () => {
    const longHeading = "H".repeat(600);
    const files = Array.from({ length: 260 }, (_, index) => ({
      path: `rules/${String(index).padStart(3, "0")}.md`,
      selections:
        index === 0
          ? Array.from({ length: 70 }, () => [
              longHeading,
              ...Array.from({ length: 70 }, (__, depth) => `depth-${depth}`),
            ])
          : [null],
      hash: "a".repeat(64),
      excerpts: [{ headingPath: [longHeading], text: "Rule" }],
    }));
    const criteria: TaskCriteria = {
      profile: {
        id: "p".repeat(300),
        origin: "project",
        manifest: { path: "profile.json", sha256: "f".repeat(64) },
      },
      packaged: Array.from({ length: 260 }, (_, index) => ({
        path: `pkg/${index}.md`,
        text: `rule ${index}`,
      })),
      files,
      changed: [],
    };
    const instructionFiles: ReviewInstructionFiles = {
      root: {
        path: "CLAUDE.md",
        sha256: "b".repeat(64),
        lines: 1,
        bytes: 6,
        content: "Root\n",
      },
      indexed: Array.from({ length: 1100 }, (_, index) => ({
        path: `packages/p${index}/CLAUDE.md`,
        sha256: "c".repeat(64),
        lines: 1,
        coveredChangedPaths: 0,
        coveredScopePaths: [],
      })),
      deleted: Array.from({ length: 1100 }, (_, index) => ({
        path: `old/p${index}/CLAUDE.md`,
      })),
    };
    const identity = buildReviewCriteriaIdentity(changeTask, criteria, instructionFiles);

    expect(validateStoredCriteriaIdentity(JSON.parse(JSON.stringify(identity)))).toEqual({
      identity,
    });
  });

  it("reports a profile origin change while retaining the profile id", () => {
    const packaged: TaskCriteria = {
      packaged: [],
      files: [],
      changed: [],
      profile: { id: "standards", origin: "package" },
    };
    const project: TaskCriteria = {
      packaged: [],
      files: [],
      changed: [],
      profile: { id: "standards", origin: "project" },
    };
    const previous = buildReviewCriteriaIdentity(changeTask, packaged, {
      indexed: [],
      deleted: [],
    });
    const current = buildReviewCriteriaIdentity(changeTask, project, {
      indexed: [],
      deleted: [],
    });
    expect(diffReviewCriteria(previous, current)).toEqual([
      {
        kind: "profile-origin",
        profile: "standards",
        previous: "package",
        current: "project",
      },
    ]);
  });

  it("fails explicitly and cleans up when the saved criteria identity is missing", async () => {
    const cleanup = vi.fn().mockResolvedValue(cleanupWarning);
    const outcome = await resolveContinuationCriteria({
      continuation: { repositoryRoot: "/repo", tasks: new Map() },
      review: { tasks: [stateTask] },
      selection: { criteria: new Map(), instructionFiles: { indexed: [], deleted: [] } },
      workspace: { cleanup },
      computeDigests: true,
    });

    expect(cleanup).toHaveBeenCalledOnce();
    expect(outcome).toMatchObject({ kind: "invalid" });
    if (outcome.kind !== "invalid") return;
    expect(outcome.reason).toContain("saved Review Criteria identity");
    expect(outcome.reason).toContain(`cleanup warning: ${cleanupWarning.message}`);
    expect(outcome.reason).toContain(`Recovery: ${cleanupWarning.recoveryCommand}`);
  });

  it("requires an admitted project override instead of substituting packaged defaults", async () => {
    temp = mkdtempSync(join(tmpdir(), "supi-review-criteria-"));
    mkdirSync(join(temp, ".pi/supi"), { recursive: true });
    writeFileSync(join(temp, ".pi/settings.json"), "{}\n");
    mkdirSync(join(temp, ".pi/supi/reviews/standards"), { recursive: true });
    writeFileSync(
      join(temp, ".pi/supi/reviews/standards/profile.json"),
      JSON.stringify({ description: "Project standards", sources: [{ path: "rules.md" }] }),
    );
    writeFileSync(join(temp, "rules.md"), "Require labels.\n");
    const projectTask: ReviewTask = {
      id: "change",
      mode: "change",
      instructions: "Review the change.",
      profile: "standards",
    };
    const baselineIdentity = {
      profile: { id: "standards", origin: "project" as const },
      packaged: [],
      files: [],
      instructionFiles: { indexed: [], deleted: [] },
    };
    const continuation = {
      repositoryRoot: temp,
      tasks: new Map([
        [
          "change",
          withPredecessor({
            conversationId: "review-conversation",
            parentCheckpointId: "checkpoint",
            baseContext: { entries: [], leafId: null },
            assignment: {
              task: projectTask,
              scope: {},
              repositoryRoot: temp,
              requestedTarget: {},
              resolvedTarget: snapshot.target,
              criteriaDigest: "0".repeat(64),
            },
            criteriaIdentity: baselineIdentity,
            reconciliationTargets: [],
            nextFindingNumber: 1,
          }),
        ],
      ]),
    };
    const cleanup = vi.fn().mockResolvedValue(undefined);
    const base = {
      workspace: { cwd: temp, cleanup },
      cwd: temp,
      review: { tasks: [projectTask] },
      scope: {},
      trust: supiProjectTrustFor(temp, true),
      snapshot: { ...snapshot, repositoryRoot: temp },
      continuation,
    };

    const rejected = await resolvePreparedCriteria({ ...base, projectProfileIds: [] });
    expect(rejected).toMatchObject({
      kind: "invalid",
      reason: expect.stringMatching(/project profile override.*packaged defaults/i),
    });
    expect(cleanup).toHaveBeenCalledOnce();

    const ready = await resolvePreparedCriteria({
      ...base,
      projectProfileIds: ["standards"],
      capture: true,
    });
    expect(ready.kind).toBe("ready");
    if (ready.kind !== "ready") return;
    expect(ready.criteriaIdentities.get("change")?.profile).toMatchObject({
      id: "standards",
      origin: "project",
      manifest: { path: ".pi/supi/reviews/standards/profile.json" },
    });
  });

  it("propagates the cleanup warning when criteria resolution fails", async () => {
    temp = mkdtempSync(join(tmpdir(), "supi-review-criteria-"));
    const cleanup = vi.fn().mockResolvedValue(cleanupWarning);
    const outcome = await resolvePreparedCriteria({
      workspace: { cwd: temp, cleanup },
      cwd: temp,
      review: {
        tasks: [
          {
            id: "state",
            mode: "state",
            instructions: "Review.",
            sources: [{ path: "missing.md" }],
          },
        ],
      },
      scope: {},
      trust: supiProjectTrustFor(temp, false),
      snapshot: { ...snapshot, repositoryRoot: temp },
    });

    expect(cleanup).toHaveBeenCalledOnce();
    expect(outcome).toMatchObject({ kind: "invalid" });
    if (outcome.kind !== "invalid") return;
    expect(outcome.reason).toContain("Missing review file");
    expect(outcome.reason).toContain(`cleanup warning: ${cleanupWarning.message}`);
    expect(outcome.reason).toContain(`Recovery: ${cleanupWarning.recoveryCommand}`);
  });

  it("computes criteria identity and digest only when a consumer requested it", async () => {
    temp = mkdtempSync(join(tmpdir(), "supi-review-criteria-"));
    const cleanup = vi.fn().mockResolvedValue(undefined);
    const options = {
      workspace: { cwd: temp, cleanup },
      cwd: temp,
      review: { tasks: [{ id: "state", mode: "state" as const, instructions: "Review." }] },
      scope: {},
      trust: supiProjectTrustFor(temp, false),
      snapshot: { ...snapshot, repositoryRoot: temp },
    };

    const unrequested = await resolvePreparedCriteria(options);
    expect(unrequested.kind).toBe("ready");
    if (unrequested.kind !== "ready") return;
    expect(unrequested.criteriaDigests.size).toBe(0);
    expect(unrequested.criteriaIdentities.size).toBe(0);
    expect(unrequested.criteriaChanges).toBeUndefined();

    const requested = await resolvePreparedCriteria({ ...options, capture: true });
    expect(requested.kind).toBe("ready");
    if (requested.kind !== "ready") return;
    expect(requested.criteriaDigests.get("state")).toMatch(/^[0-9a-f]{64}$/);
    expect(requested.criteriaIdentities.get("state")).toEqual({
      packaged: [],
      files: [],
      instructionFiles: { indexed: [], deleted: [] },
    });
    expect(requested.criteriaChanges).toBeUndefined();
  });
});
