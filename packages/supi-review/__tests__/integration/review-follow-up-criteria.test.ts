import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundHarness, ControlledChild } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fullReport,
  type ReviewHarnessExtras,
  reviewHarness,
  text,
} from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";
import { changeTask, createReviewFollowUpHelpers, stateTask } from "../helpers/review-follow-up.ts";

const sdk = vi.hoisted(() => ({ createAgentSession: vi.fn(), createAgentSessionRuntime: vi.fn() }));
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-coding-agent")>()),
  ...sdk,
}));

vi.setConfig({ testTimeout: 30_000 });

let harness: BackgroundHarness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const { inspectTarget, resultsOf, startReview, submitSuccess } = createReviewFollowUpHelpers(sdk);

async function startHarness(options: ReviewHarnessExtras = {}): Promise<BackgroundHarness> {
  harness = await reviewHarness(sdk, {}, options);
  return harness;
}

function latestUserPrompt(child: ControlledChild): string {
  const entries = child.session.sessionManager.getEntries();
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry?.type !== "message" || entry.message.role !== "user") continue;
    const content = entry.message.content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      return content
        .map((block) =>
          block && typeof block === "object" && "text" in block ? String(block.text ?? "") : "",
        )
        .join("");
    }
  }
  throw new Error("Missing Reviewer prompt entry.");
}

const projectProfileDirectory = ".pi/supi/reviews/standards";
const projectProfile = JSON.stringify({
  description: "Project standards",
  sources: [{ path: "rules.md" }],
});

describe("Review Follow-up criteria refresh", () => {
  it("continues a state follow-up with selection headings beyond former checkpoint limits", async () => {
    const current = await startHarness();
    const heading = "R".repeat(600);
    writeFileSync(
      join(current.ctx.cwd, "rules.md"),
      `# Rules\n## ${heading}\nRequire labeled output.\n`,
    );
    const task = {
      ...stateTask(),
      sources: Array.from({ length: 65 }, () => ({ path: "rules.md", section: [heading] })),
    };
    const first = await startReview(current, { target: {}, tasks: [task] }, 0);
    expect(latestUserPrompt(first.child)).toContain("Require labeled output.");
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;

    writeFileSync(
      join(current.ctx.cwd, "rules.md"),
      `# Rules\n## ${heading}\nRequire raw output.\n`,
    );
    const second = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    const prompt = latestUserPrompt(second.child);
    expect(prompt).toContain("Require raw output.");
    expect(prompt).not.toContain("Require labeled output.");
    expect(prompt).toMatch(/Review Criteria source "rules\.md" changed/);
    expect(prompt).not.toContain("## Changed files");
    expect(prompt).not.toContain("Target diff SHA-256");
    expect(prompt).not.toContain("changed in target");
    inspectTarget(second.child);
    await submitSuccess(second.child, "SECOND REVIEW");
    const followUp = await second.pending;
    const result = resultsOf(followUp)[0] as {
      changedCriteriaFiles?: unknown;
      criteriaChanges?: unknown[];
    };
    expect(result.changedCriteriaFiles).toBeUndefined();
    expect(result.criteriaChanges).toEqual([
      expect.objectContaining({ kind: "criteria-file", path: "rules.md", status: "changed" }),
    ]);
    expect(text(followUp)).toMatch(/Review Criteria source "rules\.md" changed/);
  });

  it("reports new instruction-file deletions and criteria changes in a change follow-up", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    mkdirSync(join(cwd, "old"), { recursive: true });
    writeFileSync(join(cwd, "old/CLAUDE.md"), "# Old rules\nOld instruction.\n");
    writeFileSync(join(cwd, "rules.md"), "# Rules\nOLD RULE\n");
    git(cwd, "add", "old/CLAUDE.md", "rules.md");
    git(cwd, "commit", "-m", "tracked criteria");
    const task = { ...changeTask(), sources: [{ path: "rules.md" }] };
    const first = await startReview(current, { target: {}, tasks: [task] }, 0);
    expect(latestUserPrompt(first.child)).toContain("OLD RULE");
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;

    rmSync(join(cwd, "old"), { recursive: true, force: true });
    writeFileSync(join(cwd, "rules.md"), "# Rules\nNEW RULE\n");
    const second = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    const prompt = latestUserPrompt(second.child);
    expect(prompt).toContain("NEW RULE");
    expect(prompt).not.toContain("OLD RULE");
    expect(prompt).toContain("deleted in target");
    expect(prompt).toMatch(/Review Criteria source "rules\.md" changed/);
    expect(prompt).toMatch(/Repository instruction file "old\/CLAUDE\.md" removed/);
    inspectTarget(second.child);
    await submitSuccess(second.child, "SECOND REVIEW");
    const followUp = await second.pending;
    const result = resultsOf(followUp)[0] as { criteriaChanges?: unknown[] };
    expect(result.criteriaChanges).toEqual([
      expect.objectContaining({ kind: "criteria-file", path: "rules.md", status: "changed" }),
      expect.objectContaining({
        kind: "instruction-file",
        path: "old/CLAUDE.md",
        status: "removed",
      }),
    ]);
    const report = text(followUp);
    expect(report).toMatch(/Review Criteria source "rules\.md" changed/);
    expect(report).toMatch(/Repository instruction file "old\/CLAUDE\.md" removed/);
    expect(reviewWorktrees(cwd)).toHaveLength(0);
  });

  it("delivers revised criteria and changed applicable instructions with structured changes", async () => {
    const current = await startHarness();
    writeFileSync(join(current.ctx.cwd, "rules.md"), "# Rules\nOLD REQUIREMENT\n");
    writeFileSync(join(current.ctx.cwd, "CLAUDE.md"), "# Instructions\nOLD INSTRUCTION\n");
    const task = {
      ...stateTask(),
      sources: [{ path: "rules.md" }],
    };
    const first = await startReview(current, { target: {}, tasks: [task] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    expect(latestUserPrompt(first.child)).toContain("OLD REQUIREMENT");
    expect(latestUserPrompt(first.child)).toContain("OLD INSTRUCTION");
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const firstCheckpoint = resultsOf(fresh)[0]?.checkpoint as { checkpointId: string };

    writeFileSync(join(current.ctx.cwd, "rules.md"), "# Rules\nNEW REQUIREMENT\n");
    writeFileSync(join(current.ctx.cwd, "CLAUDE.md"), "# Instructions\nNEW INSTRUCTION\n");
    const second = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    const prompt = latestUserPrompt(second.child);
    expect(prompt).toContain("NEW REQUIREMENT");
    expect(prompt).toContain("NEW INSTRUCTION");
    expect(prompt).not.toContain("OLD REQUIREMENT");
    expect(prompt).not.toContain("OLD INSTRUCTION");
    expect(prompt).toContain("## Review Criteria changes");
    expect(prompt).toMatch(
      /Review Criteria source "rules\.md" changed \(SHA-256 [0-9a-f]{64} → [0-9a-f]{64}\)/,
    );
    expect(prompt).toMatch(/Repository instruction file "CLAUDE\.md" changed/);
    inspectTarget(second.child, "rules.md", "# Rules\nNEW REQUIREMENT\n");
    await submitSuccess(second.child, "SECOND REVIEW");
    const followUp = await second.pending;
    const followResult = resultsOf(followUp)[0] as {
      criteriaChanges?: unknown[];
      checkpoint?: { checkpointId: string; parentCheckpointId: string };
    };
    expect(followResult.criteriaChanges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "criteria-file",
          path: "rules.md",
          status: "changed",
        }),
        expect.objectContaining({
          kind: "instruction-file",
          path: "CLAUDE.md",
          status: "changed",
        }),
      ]),
    );
    expect(followResult.checkpoint).toMatchObject({
      parentCheckpointId: firstCheckpoint.checkpointId,
    });
    const report = text(followUp);
    expect(fullReport(followUp)).toContain("SECOND REVIEW");
    expect(report).toContain("Findings: 0 total");
    expect(report).toMatch(/Review Criteria source "rules\.md" changed/);
    expect(report).not.toMatch(/Review Criteria source "rules\.md" changed \(SHA-256/);
    expect(report).toMatch(/Repository instruction file "CLAUDE\.md" changed/);
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);
  });

  it("refreshes project override profile sources and rejects losing the required override", async () => {
    const current = await startHarness({
      beforeStart: (directory) => {
        mkdirSync(join(directory, projectProfileDirectory), { recursive: true });
        writeFileSync(join(directory, projectProfileDirectory, "profile.json"), projectProfile);
        git(directory, "add", "-f", `${projectProfileDirectory}/profile.json`);
        git(directory, "commit", "-m", "add project profile");
      },
    });
    writeFileSync(join(current.ctx.cwd, "rules.md"), "OLD PROJECT RULE\n");
    const task = {
      ...stateTask(),
      profile: "standards",
    };
    const first = await startReview(current, { target: {}, tasks: [task] }, 0);
    const firstPrompt = latestUserPrompt(first.child);
    expect(firstPrompt).toContain("OLD PROJECT RULE");
    expect(firstPrompt).not.toContain("Feature Envy");
    inspectTarget(first.child);
    await submitSuccess(first.child, "FIRST REVIEW");
    const fresh = await first.pending;
    const conversationId = resultsOf(fresh)[0]?.conversationId as string;
    const firstCheckpoint = resultsOf(fresh)[0]?.checkpoint as { checkpointId: string };

    writeFileSync(join(current.ctx.cwd, "rules.md"), "NEW PROJECT RULE\n");
    writeFileSync(join(current.ctx.cwd, "extra.md"), "EXTRA PROJECT RULE\n");
    writeFileSync(
      join(current.ctx.cwd, projectProfileDirectory, "profile.json"),
      JSON.stringify({
        description: "Project standards",
        sources: [{ path: "rules.md" }, { path: "extra.md" }],
      }),
    );
    const second = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      1,
    );
    const prompt = latestUserPrompt(second.child);
    expect(prompt).toContain("NEW PROJECT RULE");
    expect(prompt).toContain("EXTRA PROJECT RULE");
    expect(prompt).not.toContain("Feature Envy");
    expect(prompt).toMatch(/Review Criteria source "rules\.md" changed/);
    expect(prompt).toMatch(/Review Criteria source "extra\.md" added/);
    expect(prompt).toMatch(
      /Review Criteria source "\.pi\/supi\/reviews\/standards\/profile\.json" changed/,
    );
    inspectTarget(second.child, "rules.md", "NEW PROJECT RULE\n");
    await submitSuccess(second.child, "SECOND REVIEW");
    const followUp = await second.pending;
    expect(resultsOf(followUp)[0]?.criteriaChanges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "criteria-file", path: "rules.md", status: "changed" }),
        expect.objectContaining({ kind: "criteria-file", path: "extra.md", status: "added" }),
        expect.objectContaining({
          kind: "criteria-file",
          path: `${projectProfileDirectory}/profile.json`,
          status: "changed",
        }),
      ]),
    );
    const secondCheckpoint = resultsOf(followUp)[0]?.checkpoint as {
      checkpointId: string;
      parentCheckpointId: string;
    };
    expect(secondCheckpoint.parentCheckpointId).toBe(firstCheckpoint.checkpointId);
    const report = text(followUp);
    expect(report).toMatch(/Review Criteria source "extra\.md" added/);
    expect(report).toMatch(
      /Review Criteria source "\.pi\/supi\/reviews\/standards\/profile\.json" changed/,
    );
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);

    rmSync(join(current.ctx.cwd, projectProfileDirectory), { recursive: true, force: true });
    await current.reopenParent();
    const childrenBefore = current.children.length;
    await expect(
      current.invoke("review_run", {
        mode: "foreground",
        target: {},
        tasks: [{ continue: { conversationId } }],
      }),
    ).rejects.toThrow(/project profile override/i);
    expect(current.children).toHaveLength(childrenBefore);
    expect(reviewWorktrees(current.ctx.cwd)).toHaveLength(0);

    mkdirSync(join(current.ctx.cwd, projectProfileDirectory), { recursive: true });
    writeFileSync(
      join(current.ctx.cwd, projectProfileDirectory, "profile.json"),
      JSON.stringify({
        description: "Project standards",
        sources: [{ path: "rules.md" }, { path: "extra.md" }],
      }),
    );
    await current.reopenParent();
    const third = await startReview(
      current,
      { target: {}, tasks: [{ continue: { conversationId } }] },
      childrenBefore,
    );
    inspectTarget(third.child);
    await submitSuccess(third.child, "THIRD REVIEW");
    const resumed = await third.pending;
    expect(resultsOf(resumed)[0]).toMatchObject({
      status: "completed",
      conversationId,
      checkpoint: { parentCheckpointId: secondCheckpoint.checkpointId },
    });
  });
});
