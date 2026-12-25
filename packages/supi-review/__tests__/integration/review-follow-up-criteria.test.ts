import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reviewRunOutputSchema } from "@mrclrchtr/supi-agent-runtime/api";
import type { BackgroundHarness, ControlledChild } from "@mrclrchtr/supi-test-utils/background";
import { Value } from "typebox/value";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fullReport,
  type ReviewHarnessExtras,
  reviewHarness,
  text,
} from "../helpers/background-review.ts";
import { git, reviewWorktrees } from "../helpers/git.ts";
import { fakeIssue } from "../helpers/github-issue.ts";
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

const {
  inspectTarget,
  resultsOf,
  startReview,
  submitSuccess,
  submitVerification,
  verificationBaseline,
} = createReviewFollowUpHelpers(sdk);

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

const issueSource = { githubIssue: "owner/repo#123", section: ["Acceptance"] };

const sha256 = (body: string) => createHash("sha256").update(body).digest("hex");

describe("Review Follow-up criteria refresh", () => {
  it("retries a failed issue refresh from the previous conversation and compares successive bodies", async () => {
    const current = await startHarness({ persistentParent: true });
    const { update, fail } = fakeIssue();
    const original = "# Acceptance\nRequire labeled output.\n";
    const revised = "# Acceptance\nRequire raw output.\n";
    update(original);
    const task = { ...stateTask(), sources: [issueSource] };
    const first = await startReview(current, { target: {}, tasks: [task] }, 0);
    inspectTarget(first.child);
    await submitSuccess(first.child);
    const fresh = await first.pending;
    const output = JSON.parse(JSON.stringify(fresh.structuredContent));
    expect(Value.Check(reviewRunOutputSchema, output)).toBe(true);
    expect(output).toMatchObject({
      results: [
        { issueSources: [{ githubIssue: issueSource.githubIssue, sha256: sha256(original) }] },
      ],
    });
    expect(JSON.stringify(output)).not.toContain("Require labeled output.");
    const initial = resultsOf(fresh)[0];
    const conversationId = initial?.conversationId;
    const checkpoint = initial?.checkpoint as { checkpointId: string };
    const request = { mode: "foreground", target: {}, tasks: [{ continue: { conversationId } }] };

    await current.reopenParent();
    fail();
    await expect(current.invoke("review_run", request)).rejects.toThrow(/HTTP 503.*connectivity/);
    expect(current.children).toHaveLength(1);

    update(revised);
    const retry = await startReview(current, request, 1);
    expect(latestUserPrompt(retry.child)).toContain("Require raw output.");
    expect(latestUserPrompt(retry.child)).not.toContain("Require labeled output.");
    inspectTarget(retry.child);
    await submitSuccess(retry.child);
    expect(resultsOf(await retry.pending)[0]).toMatchObject({
      conversationId,
      checkpoint: { parentCheckpointId: checkpoint.checkpointId },
      issueSources: [{ sha256: sha256(revised), selections: [["Acceptance"]] }],
      criteriaChanges: [
        {
          kind: "github-issue",
          status: "changed",
          previousSha256: sha256(original),
          currentSha256: sha256(revised),
        },
      ],
    });

    const unchanged = await startReview(current, request, 2);
    inspectTarget(unchanged.child);
    await submitSuccess(unchanged.child);
    const result = resultsOf(await unchanged.pending)[0];
    expect(result?.issueSources).toMatchObject([{ sha256: sha256(revised) }]);
    expect(result?.criteriaChanges ?? []).toEqual([]);
  });

  it("verifies only against approvals in the latest selected issue section", async () => {
    const current = await startHarness();
    const cwd = current.ctx.cwd;
    const { update } = fakeIssue();
    const stale = "Alice accepts the frozen value for the preview.";
    const excluded = "Alice accepts the frozen value for the beta.";
    const decision = "Alice accepts the frozen value for this release.";
    const original = `# Acceptance\n${stale}\n`;
    const revised = `# Acceptance\n${decision}\n# Notes\n${excluded}\n`;
    update(original);
    const task = { ...changeTask(), sources: [issueSource] };
    const { report } = await verificationBaseline(current, task);
    const conversationId = resultsOf(report)[0]?.conversationId;

    update(revised);
    writeFileSync(join(cwd, "tracked.txt"), "frozen for release\n");
    git(cwd, "commit", "-am", "C");
    const { child, pending } = await startReview(
      current,
      { tasks: [{ verify: { conversationId } }] },
      1,
    );
    const prompt = latestUserPrompt(child);
    expect(prompt).toContain(decision);
    expect(prompt).not.toContain(stale);
    expect(prompt).not.toContain(excluded);
    inspectTarget(child, "tracked.txt", "frozen for release\n");
    const accept = (quote: string) =>
      submitVerification(child, {
        reconciliation: [
          {
            reference: "F1",
            disposition: "accepted",
            explanation: "Authorized exception",
            authorization: { by: "Alice", quote },
          },
        ],
      });
    await expect(accept(stale)).rejects.toThrow(/authorization/i);
    await expect(accept(excluded)).rejects.toThrow(/authorization/i);
    await accept(decision);
    child.finish("Checked tracked.txt");
    expect(resultsOf(await pending)[0]).toMatchObject({
      outcome: "verified",
      issueSources: [{ sha256: sha256(revised), selections: [["Acceptance"]] }],
      criteriaChanges: [
        {
          kind: "github-issue",
          previousSha256: sha256(original),
          currentSha256: sha256(revised),
        },
      ],
    });
  });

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
