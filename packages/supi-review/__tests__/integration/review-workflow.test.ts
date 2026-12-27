import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAgentDir, ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { useRepositoryTemplate } from "@mrclrchtr/supi-test-utils/git";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeIssue } from "../helpers/github-issue.ts";
import { testReviewers } from "../helpers/reviewers.ts";

const mocks = vi.hoisted(() => ({
  runReviewer: vi.fn(),
}));
vi.mock("../../src/tool/review_run/runner.ts", () => ({ runReviewer: mocks.runReviewer }));

import type { AgentRunContext, AgentRunProviderAuthority } from "@mrclrchtr/supi-agent-runtime/api";
import { isRootCommit, resolveReviewSnapshot } from "../../src/git.ts";
import { REVIEW_LIMITS } from "../../src/review-limits.ts";
import { formatReviewBatch } from "../../src/tool/review_run/format.ts";
import { runReview } from "../../src/tool/review_run/workflow.ts";
import type { ReviewModelSelection, ReviewTask } from "../../src/types.ts";

vi.setConfig({ testTimeout: 20_000 });

let cancelPendingReviews: Array<() => void> = [];
let releasePendingCatalogues: Array<() => void> = [];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function timeout(ms: number): Promise<"timeout"> {
  return new Promise((resolve) => setTimeout(() => resolve("timeout"), ms));
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

const initializeRepository = useRepositoryTemplate((cwd) => {
  git(cwd, "init");
  git(cwd, "config", "user.email", "test@example.com");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "config", "tag.gpgSign", "false");
  git(cwd, "config", "core.hooksPath", "/dev/null");
  writeFileSync(join(cwd, "tracked.txt"), "base\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  return git(cwd, "rev-parse", "HEAD");
});

const model = { canonicalId: "provider/reviewer", model: {} } as ReviewModelSelection;
const changeTask: ReviewTask = { id: "change", instructions: "Review the change.", mode: "change" };
const stateTask: ReviewTask = { id: "state", instructions: "Review the state.", mode: "state" };

function successfulReviewer(): void {
  mocks.runReviewer.mockImplementation(async (invocation) => ({
    kind: "success",
    modelId: model.canonicalId,
    reviewerExtensionSetStatus: "active",
    value: {
      summary: `Reviewed ${invocation.task.id}.`,
      findings: [],
      criteriaCoverage: { status: "complete" },
    },
  }));
}

function review(
  cwd: string,
  target: Parameters<typeof runReview>[0]["target"],
  tasks: ReviewTask[],
) {
  return runReview({ cwd, target, review: { tasks }, reviewers: testReviewers(model) });
}

describe("runReview exact Review Target workflow", () => {
  let cwd: string;
  let initialCommit: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "supi-review-workflow-"));
    initialCommit = initializeRepository(cwd);
    mocks.runReviewer.mockReset();
    successfulReviewer();
  });

  afterEach(() => {
    for (const cancel of cancelPendingReviews) cancel();
    cancelPendingReviews = [];
    for (const release of releasePendingCatalogues) release();
    releasePendingCatalogues = [];
    rmSync(cwd, { recursive: true, force: true });
  });

  it.each([
    ["a PR", "body", { pull_request: {} }, /pull request/],
    ["an empty body", null, {}, /empty/i],
    [
      "a transferred issue",
      "# Rules",
      { html_url: "https://github.com/other/repo/issues/1" },
      /transfer/,
    ],
    ["missing headings", "# Other", {}, /missing section.*entire source/s],
    ["ambiguous headings", "# Rules\na\n# Rules\nb", {}, /ambiguous section.*entire source/s],
    ["the combined budget", `# Rules\n${"é".repeat(49995)}`, {}, /100000/],
  ] as const)(
    "rejects %s in issue criteria before dispatching siblings",
    async (_, body, extra, reason) => {
      fakeIssue().update(body, extra);
      const result = await review(cwd, {}, [
        stateTask,
        {
          ...stateTask,
          id: "other",
          sources: [{ path: "tracked.txt" }, { githubIssue: "owner/repo#123", section: ["Rules"] }],
        },
      ]);
      expect(result).toMatchObject({ kind: "invalid", reason: expect.stringMatching(reason) });
      expect(mocks.runReviewer).not.toHaveBeenCalled();
    },
  );

  it("freezes one issue per run, isolates sections and reports provenance without reviewer history", async () => {
    const a = "## Mobile\nCheck touch targets.\n";
    const b = "## Desktop\nCheck hover labels.\n";
    const { calls, update, url } = fakeIssue();
    update(a + b);
    const githubIssue = "owner/repo#123";
    const result = await review(
      cwd,
      {},
      ["Mobile", "Desktop"].map((id) => ({
        ...stateTask,
        id,
        sources: [{ githubIssue, section: [id] }],
      })),
    );
    if (result.kind !== "completed") throw new Error(result.reason);
    expect(calls()).toHaveLength(1);
    expect(calls()[0]).toContain("repos/owner/repo/issues/123");
    const hash = createHash("sha256")
      .update(a + b)
      .digest("hex");
    for (const [call] of mocks.runReviewer.mock.calls) {
      const mobile = call.task.id === "Mobile";
      expect(call.prompt).toContain(mobile ? a : b);
      expect(call.prompt).not.toContain(mobile ? b : a);
      expect(call.prompt).toContain(hash);
    }
    expect(result.details.results.map((r) => r.issueSources)).toEqual(
      ["Mobile", "Desktop"].map((id) => [
        expect.objectContaining({ githubIssue, url, sha256: hash, selections: [[id]] }),
      ]),
    );
    expect(formatReviewBatch(result.details)).toContain(hash);
    update("New requirements");
    await review(cwd, {}, [{ ...stateTask, sources: [{ githubIssue }] }]);
    expect(mocks.runReviewer.mock.calls.at(-1)?.[0].prompt).toContain("New requirements");
  });

  function profile(id: string, manifest: object) {
    const directory = join(cwd, ".pi", "supi", "reviews", id);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(cwd, ".pi/settings.json"), "{}");
    writeFileSync(
      join(directory, "profile.json"),
      JSON.stringify({ description: id, ...manifest }),
    );
    return directory;
  }

  it("delivers only the selected packaged method in each change packet without project trust", async () => {
    writeFileSync(join(cwd, "tracked.txt"), "changed");
    const result = await review(
      cwd,
      {},
      ["standards", "spec", "states"].map((id) => ({
        id,
        mode: "change",
        profile: id,
      })),
    );
    if (result.kind !== "completed") throw new Error(result.reason);
    const [standards, spec, states] = mocks.runReviewer.mock.calls.map(([call]) => call.prompt);
    expect(standards).toMatch(/Package: supi-review\/standards\/.+SHA-256: [a-f0-9]{64}/);
    expect(standards).toContain("Feature Envy");
    expect(spec).toContain("scope creep");
    expect(states).toContain("Partial failure");
    expect(states).not.toContain("Feature Envy");
    expect(JSON.stringify(result.details)).not.toContain("Feature Envy");
  });

  it("keeps captured reviewer context out of parent-facing review results", async () => {
    const context: AgentRunContext = {
      entries: [
        {
          type: "message",
          id: "saved",
          parentId: null,
          timestamp: "2026-01-01T00:00:00.000Z",
          message: { role: "user", content: "PRIVATE REVIEWER TRANSCRIPT", timestamp: 1 },
        },
      ],
      leafId: "saved",
    };
    mocks.runReviewer.mockImplementationOnce(async () => ({
      kind: "success",
      modelId: model.canonicalId,
      reviewerExtensionSetStatus: "active",
      context,
      value: { summary: "Done", findings: [], criteriaCoverage: { status: "complete" } },
    }));

    const result = await review(cwd, {}, [stateTask]);
    if (result.kind !== "completed") throw new Error(result.reason);
    expect(result.details.results[0]).not.toHaveProperty("context");
    expect(JSON.stringify(result)).not.toContain("PRIVATE REVIEWER TRANSCRIPT");
    expect(formatReviewBatch(result.details)).not.toContain("PRIVATE REVIEWER TRANSCRIPT");
  });

  it("inherits package instructions only for change profiles without their own instructions", async () => {
    profile("standards", { sources: [{ path: "rules.md" }] });
    const dir = profile("states", { instructions: "INSTRUCTIONS.md" });
    writeFileSync(join(dir, "INSTRUCTIONS.md"), "Trace cart expiry");
    writeFileSync(join(cwd, "rules.md"), "Require labels");
    const result = await runReview({
      cwd,
      projectTrusted: true,
      projectProfileIds: ["standards", "states"],
      reviewers: testReviewers(model),
      target: {},
      review: {
        tasks: [
          { id: "a", mode: "change", profile: "standards" },
          { id: "b", mode: "change", profile: "states" },
          { id: "c", mode: "state", profile: "standards" },
        ],
      },
    });
    if (result.kind !== "completed") throw new Error(result.reason);
    const [standards, states, state] = mocks.runReviewer.mock.calls.map(([call]) => call.prompt);
    expect(standards).toContain("Feature Envy");
    expect(standards).toContain("Require labels");
    expect(states).toContain("Trace cart expiry");
    expect(states).not.toContain("Package: supi-review/");
    expect(state).toContain("Require labels");
    expect(state).not.toContain("Feature Envy");
  });

  it("never substitutes a package method for a missing admitted project profile", async () => {
    profile("standards", { sources: [{ path: "rules.md" }] });
    writeFileSync(join(cwd, "tracked.txt"), "changed");
    git(cwd, "commit", "-am", "change");
    const result = await runReview({
      cwd,
      projectTrusted: true,
      projectProfileIds: ["standards"],
      reviewers: testReviewers(model),
      target: { committed: { from: "HEAD~1" } },
      review: { tasks: [changeTask, { id: "b", mode: "change", profile: "standards" }] },
    });
    expect(result).toMatchObject({
      kind: "invalid",
      reason: expect.stringContaining("profile.json"),
    });
    expect(mocks.runReviewer).not.toHaveBeenCalled();
  });

  it("rejects a package-only profile in a state task before fan-out", async () => {
    const result = await review(cwd, {}, [{ id: "a", mode: "state", profile: "states" }]);
    expect(result).toMatchObject({
      kind: "invalid",
      reason: expect.stringContaining("change mode"),
    });
    expect(mocks.runReviewer).not.toHaveBeenCalled();
  });

  it("isolates selected criteria and resolves them from the target rather than the caller checkout", async () => {
    const source = { path: "rules.md", section: ["UI", "Tests"] };
    profile("ui", { sources: [source] });
    const dir = profile("standards", { instructions: "INSTRUCTIONS.md" });
    writeFileSync(join(dir, "INSTRUCTIONS.md"), "Check duplication");
    writeFileSync(
      join(cwd, "rules.md"),
      "# Quality\n[doc]: https://example.org/a\n[doc]: https://example.org/b\n\n## UI\n### Tests\nCheck labels\n\n```\n## Example\n```\n#### Forms\nCheck focus\n## Server\n### Tests\nCheck logging\n",
    );
    git(cwd, "add", "-f", ".pi", "rules.md");
    git(cwd, "commit", "-m", "criteria");
    writeFileSync(join(cwd, "rules.md"), "# Changed locally");
    const result = await runReview({
      cwd,
      projectTrusted: true,
      reviewers: testReviewers(model),
      projectProfileIds: ["ui", "standards"],
      target: { committed: { from: "HEAD~1" } },
      review: {
        tasks: [
          {
            id: "a",
            mode: "change",
            profile: "ui",
            sources: [{ path: "rules.md", section: ["Forms"] }],
            instructions: "Focus on forms",
          },
          { id: "b", mode: "state", profile: "standards" },
        ],
      },
    });
    if (result.kind !== "completed") throw new Error(result.reason);
    expect(formatReviewBatch(result.details)).toContain(".pi/supi/reviews/ui/profile.json");
    expect(result.details.results[0].changedCriteriaFiles).toContain("rules.md");
    expect(result.details.results[1].changedCriteriaFiles).toBeUndefined();
    const [ui, standards] = mocks.runReviewer.mock.calls.map(([call]) => call.prompt);
    expect(ui).toContain("Focus on forms");
    expect(ui).toMatch(/Quality.+UI.+Tests/);
    expect(ui).toContain("Check labels");
    expect(ui.match(/Check focus/g)).toHaveLength(1);
    expect(ui).not.toContain("Check logging");
    expect(ui).not.toContain("Check duplication");
    expect(standards).toContain("Check duplication");
    expect(standards).not.toContain("Check labels");
    expect(standards).not.toContain(".pi/supi/reviews/standards/profile.json");
  });

  it("selects the same frozen section through a skill alias and its direct path", async () => {
    const skill = ".agents/skills/code-review";
    const alias = ".pi/skills/code-review";
    const direct = `${skill}/rules.md`;
    mkdirSync(join(cwd, skill), { recursive: true });
    mkdirSync(join(cwd, ".pi/skills"), { recursive: true });
    symlinkSync(`../../${skill}`, join(cwd, alias));
    symlinkSync("rules.md", join(cwd, skill, "SKILL.md"));
    const section = ["3. Identify the standards sources"];
    writeFileSync(join(cwd, direct), `## ${section[0]}\nFrozen rule\n## Other\nExcluded rule`);
    git(cwd, "add", "-f", ".pi", ".agents");
    git(cwd, "commit", "-m", "freeze skill");
    unlinkSync(join(cwd, alias));
    writeFileSync(join(cwd, direct), `## ${section[0]}\nLive rule`);

    const result = await review(cwd, { committed: { from: "HEAD~1" } }, [
      { ...changeTask, id: "alias", sources: [{ path: `${alias}/SKILL.md`, section }] },
      { ...stateTask, id: "direct", sources: [{ path: direct, section }] },
    ]);
    if (result.kind !== "completed") throw new Error(result.reason);
    expect(result.details.results[0].changedCriteriaFiles).toEqual(
      expect.arrayContaining([alias, `${skill}/SKILL.md`, direct]),
    );
    expect(mocks.runReviewer).toHaveBeenCalledTimes(2);
    for (const [{ prompt }] of mocks.runReviewer.mock.calls) {
      expect(prompt).toContain("Frozen rule");
      expect(prompt).not.toMatch(/Live rule|Excluded rule/);
    }
  });

  it.each([
    ["escape/../tracked.txt", /Escaping review symlink/],
    [".git/../tracked.txt", /Forbidden review source/],
    ["alias", /Too many review symlinks/],
    ["missing", /Missing review file/],
    [".", /Expected regular review file/],
  ] as const)("rejects unsafe or invalid frozen link target %s", async (target, reason) => {
    symlinkSync("..", join(cwd, "escape"));
    symlinkSync(target, join(cwd, "alias"));
    const result = await review(cwd, {}, [{ ...stateTask, sources: [{ path: "alias" }] }]);
    expect(result).toMatchObject({ kind: "invalid", reason: expect.stringMatching(reason) });
    expect(mocks.runReviewer).not.toHaveBeenCalled();
  });

  it("accepts a suggested heading path on retry without disclosing body text", async () => {
    const path = "tracked.txt";
    writeFileSync(join(cwd, path), "# Other\nPrivate notes\n# UI\n## Result handling\nDetails\n");
    const select = (section: string[]) =>
      review(cwd, {}, [{ ...stateTask, sources: [{ path, section }] }]);
    const result = await select(["Result rules"]);
    if (result.kind !== "invalid") throw new Error("Expected missing section");
    expect(result.reason).toContain(path);
    expect(result.reason).not.toContain("Private notes");
    expect(mocks.runReviewer).not.toHaveBeenCalled();
    const suggestion = result.reason.match(/^- (\[.*\])$/m)?.[1];
    expect(suggestion).toBe('["UI","Result handling"]');
    expect(await select(JSON.parse(suggestion ?? "null"))).toMatchObject({ kind: "completed" });
  });

  it("explains explicit whole-source selection when there are no headings", async () => {
    const sources = [{ path: "tracked.txt", section: ["Missing"] }];
    const result = await review(cwd, {}, [{ ...stateTask, sources }]);
    expect(result).toMatchObject({
      kind: "invalid",
      reason: expect.stringMatching(/no .*headings.*omit section.*entire source/is),
    });
  });

  it("bounds heading suggestions and skips paths ambiguous under suffix matching", async () => {
    const path = "tracked.txt";
    const long = "x".repeat(8000);
    const headings = Array.from({ length: 30 }, (_, i) => `# Topic ${i}`);
    writeFileSync(
      join(cwd, path),
      [`# ${long}`, "# Tests", "# UI", "## Tests", ...headings].join("\n"),
    );
    const sources = [{ path, section: [long, "Tests missing"] }];
    const result = await review(cwd, {}, [{ ...stateTask, sources }]);
    if (result.kind !== "invalid") throw new Error("Expected missing section");
    expect(result.reason.length).toBeLessThan(6000);
    expect(result.reason).toContain('["UI","Tests"]');
    expect(result.reason).not.toContain('["Tests"]');
    expect(result.reason).toMatch(/omitted/);
    expect(result.reason.match(/^- \[/gm)).toHaveLength(10);
  });

  it("keeps relative symlinks forbidden for profile manifests", async () => {
    const dir = profile("rules", { sources: [{ path: "tracked.txt" }] });
    const manifest = join(dir, "profile.json");
    writeFileSync(join(dir, "real.json"), readFileSync(manifest));
    unlinkSync(manifest);
    symlinkSync("real.json", manifest);
    const result = await runReview({
      cwd,
      projectTrusted: true,
      reviewers: testReviewers(model),
      target: {},
      review: { tasks: [{ ...stateTask, profile: "rules" }] },
    });
    expect(result).toMatchObject({ kind: "invalid", reason: expect.stringMatching(/symlink/) });
    expect(mocks.runReviewer).not.toHaveBeenCalled();
  });

  it.each([
    ["missing profile", undefined, /profile.json/],
    ["untrusted", { instructions: "INSTRUCTIONS.md" }, /trust/],
    ["missing instructions", { instructions: "INSTRUCTIONS.md" }, /INSTRUCTIONS.md/],
    [
      "missing section",
      { sources: [{ path: "tracked.txt", section: ["Other"] }] },
      /missing section.*Other/,
    ],
    [
      "ambiguous",
      { sources: [{ path: "tracked.txt", section: ["Tests"] }] },
      /ambiguous section.*Tests.*\["UI","Tests"\].*\["Server","Tests"\]/s,
    ],
    ["link", { sources: [{ path: "alias/tracked.txt" }] }, /Invalid review symlink/],
    ["policy", { tools: ["bash"] }, /tools/],
    ["budget", { sources: [{ path: "large.txt" }] }, /100000/],
  ] as const)("rejects %s before starting any task", async (label, manifest, reason) => {
    if (manifest) profile("rules", manifest);
    else {
      mkdirSync(join(cwd, ".pi"));
      writeFileSync(join(cwd, ".pi/settings.json"), "{}");
    }
    if (label === "link") symlinkSync(cwd, join(cwd, "alias"));
    if (label === "budget") writeFileSync(join(cwd, "large.txt"), "é".repeat(50001));
    writeFileSync(join(cwd, "tracked.txt"), "# UI\n## Tests\n# Server\n## Tests\n");
    const result = await runReview({
      cwd,
      target: {},
      projectTrusted: label !== "untrusted",
      reviewers: testReviewers(model),
      review: { tasks: [stateTask, { id: "second", mode: "state", profile: "rules" }] },
    });
    expect(result).toMatchObject({ kind: "invalid", reason: expect.stringMatching(reason) });
    expect(mocks.runReviewer).not.toHaveBeenCalled();
  });

  it("freezes inline sources before bootstrap and reads new rules on the next review", async () => {
    const run = () =>
      runReview({
        cwd,
        target: {},
        reviewers: testReviewers(model),
        bootstrapCommand: "echo bootstrap > tracked.txt",
        review: { tasks: [{ ...stateTask, sources: [{ path: "tracked.txt" }] }] },
      });
    writeFileSync(join(cwd, "tracked.txt"), "Original rule");
    expect(await run()).toMatchObject({ kind: "completed" });
    writeFileSync(join(cwd, "tracked.txt"), "Updated rule");
    expect(await run()).toMatchObject({ kind: "completed" });
    expect(mocks.runReviewer.mock.calls[0][0].prompt).toContain("Original rule");
    expect(mocks.runReviewer.mock.calls[1][0].prompt).toContain("Updated rule");
  });

  it("captures one auxiliary catalogue per opted-in Review and shares it across Reviewer fanout", async () => {
    const getAvailableAuxiliaryModels = vi.fn().mockResolvedValue({
      classifiers: [{ provider: "classifier-provider", id: "reviewer-classifier" }],
      images: [{ provider: "image-provider", id: "reviewer-image" }],
    });
    const providerAuthority = {
      getAvailableAuxiliaryModels,
      classify: vi.fn(),
      generateImages: vi.fn(),
    } as unknown as AgentRunProviderAuthority;
    const reviewInput = { tasks: [stateTask, { ...stateTask, id: "state-2" }] };

    await runReview({
      cwd,
      target: {},
      review: reviewInput,
      reviewers: testReviewers(model),
      providerAuthority,
    });
    expect(getAvailableAuxiliaryModels).not.toHaveBeenCalled();
    expect(
      mocks.runReviewer.mock.calls.every(
        ([invocation]) => !("authorizedAuxiliaryModels" in invocation),
      ),
    ).toBe(true);

    mocks.runReviewer.mockClear();
    const usage = (value: number) => ({
      input: value,
      output: value,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: value * 2,
      cost: { input: value, output: value, cacheRead: 0, cacheWrite: 0, total: value * 2 },
    });
    for (const value of [1, 2]) {
      mocks.runReviewer.mockImplementationOnce(async (invocation) => ({
        kind: "success",
        modelId: model.canonicalId,
        reviewerExtensionSetStatus: "active",
        usage: usage(value),
        value: {
          summary: `Reviewed ${invocation.task.id}.`,
          findings: [],
          criteriaCoverage: { status: "complete" },
        },
      }));
    }
    const enabledOutcome = await runReview({
      cwd,
      target: {},
      review: reviewInput,
      reviewers: testReviewers(model),
      providerAuthority,
      reviewerCodemodeEnabled: true,
    });

    expect(enabledOutcome).toMatchObject({
      kind: "completed",
      usage: {
        input: 3,
        output: 3,
        totalTokens: 6,
        cost: { input: 3, output: 3, total: 6 },
      },
    });
    expect(getAvailableAuxiliaryModels).toHaveBeenCalledOnce();
    const snapshots = mocks.runReviewer.mock.calls.map(
      ([invocation]) => invocation.authorizedAuxiliaryModels,
    );
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]).toBe(snapshots[1]);
    expect(snapshots[0]).toMatchObject({
      classifiers: [{ provider: "classifier-provider", id: "reviewer-classifier" }],
      images: [{ provider: "image-provider", id: "reviewer-image" }],
    });
    expect(Object.isFrozen(snapshots[0])).toBe(true);

    mocks.runReviewer.mockClear();
    await runReview({
      cwd,
      target: {},
      review: { tasks: [stateTask] },
      reviewers: testReviewers(model),
      providerAuthority,
      reviewerCodemodeEnabled: true,
    });
    expect(getAvailableAuxiliaryModels).toHaveBeenCalledTimes(2);
    expect(mocks.runReviewer.mock.calls[0]?.[0].authorizedAuxiliaryModels).not.toBe(snapshots[0]);
  });

  it("returns on cancellation while catalogue lookup is pending and never starts late workflow work", async () => {
    const catalogue = deferred<{
      classifiers: never[];
      images: never[];
    }>();
    releasePendingCatalogues.push(() => catalogue.resolve({ classifiers: [], images: [] }));
    const getAvailableAuxiliaryModels = vi.fn(() => catalogue.promise);
    const providerAuthority = {
      getAvailableAuxiliaryModels,
      classify: vi.fn(),
      generateImages: vi.fn(),
    } as unknown as AgentRunProviderAuthority;
    const controller = new AbortController();
    cancelPendingReviews.push(() => controller.abort());
    const beforeWorktrees = git(cwd, "worktree", "list", "--porcelain");
    const pending = runReview({
      cwd,
      target: {},
      review: { tasks: [stateTask] },
      reviewers: testReviewers(model),
      providerAuthority,
      reviewerCodemodeEnabled: true,
      signal: controller.signal,
    });
    const pendingOutcome = pending.then(
      () => "resolved",
      () => "rejected",
    );
    await vi.waitFor(() => expect(getAvailableAuxiliaryModels).toHaveBeenCalledOnce());

    controller.abort(new Error("Review invocation canceled."));
    await expect(Promise.race([pendingOutcome, timeout(250)])).resolves.toBe("rejected");
    await expect(pending).rejects.toThrow("Review invocation canceled.");

    catalogue.resolve({ classifiers: [], images: [] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.runReviewer).not.toHaveBeenCalled();
    expect(git(cwd, "worktree", "list", "--porcelain")).toBe(beforeWorktrees);
  });

  it("resolves branch, hash, ~, ^, and peeled tags to exact endpoint commits", async () => {
    const base = initialCommit;
    git(cwd, "tag", "-a", "annotated-base", "-m", "base tag", base);
    writeFileSync(join(cwd, "tracked.txt"), "tip\n");
    git(cwd, "commit", "-am", "tip");
    const tip = git(cwd, "rev-parse", "HEAD");
    git(cwd, "branch", "review-tip", tip);
    git(cwd, "tag", "light-tip", tip);

    const expected = { fromCommit: base, toCommit: tip, includeUncommittedChanges: false };
    for (const committed of [
      { from: "HEAD^", to: "light-tip" },
      { from: "HEAD~1", to: "HEAD" },
      { from: "annotated-base", to: tip },
      { from: base },
    ]) {
      const snapshot = await resolveReviewSnapshot(cwd, { committed });
      expect(snapshot.target).toEqual(expected);
    }

    // Materialize the resolved pair once, with HEAD elsewhere so a fallback cannot pass.
    git(cwd, "commit", "--allow-empty", "-m", "advance HEAD");
    const target = { committed: { from: base.slice(0, 12), to: "review-tip" } };
    const outcome = await review(cwd, target, [changeTask]);
    if (outcome.kind !== "completed") throw new Error(outcome.reason);
    expect(outcome.details.snapshot.target).toEqual(expected);
    expect(outcome.details.workspaceReceipt).toMatchObject({
      ...expected,
      expectedWorkspaceHead: tip,
      observedWorkspaceHead: tip,
    });
  });

  it("rejects blank, range, tree, and blob endpoint syntax", async () => {
    const tree = git(cwd, "rev-parse", "HEAD^{tree}");
    const blob = git(cwd, "rev-parse", "HEAD:tracked.txt");
    for (const from of [
      "  ",
      "HEAD~1..HEAD",
      "HEAD...HEAD",
      "HEAD^@",
      "HEAD^!",
      "HEAD^-",
      tree,
      blob,
    ]) {
      const outcome = await review(cwd, { committed: { from, to: "HEAD" } }, [changeTask]);
      expect(outcome.kind).toBe("no-target");
      if (outcome.kind === "no-target") expect(outcome.reason).toMatch(/blank|range|commit/i);
    }
    for (const [from, reason] of [
      ["^HEAD", /range/i],
      ["HEAD ^", /whitespace/i],
    ] as const) {
      const outcome = await review(cwd, { committed: { from, to: "HEAD" } }, [changeTask]);
      expect(outcome).toMatchObject({ kind: "no-target", reason: expect.stringMatching(reason) });
    }
    expect(mocks.runReviewer).not.toHaveBeenCalled();
  });

  it("rejects removed runtime input fields before workspace creation", async () => {
    const before = git(cwd, "worktree", "list", "--porcelain");
    const inputs = [
      {
        target: { kind: "current-state" },
        review: { tasks: [stateTask] },
        reason: /Review Target field kind is not supported/i,
      },
      {
        target: {},
        review: { tasks: [stateTask], prepared: {} },
        reason: /Review input field prepared is not supported/i,
      },
      {
        target: {},
        review: {
          tasks: [{ ...stateTask, findingScope: "criteria-only" }],
        },
        reason: /Review Task field findingScope is not supported/i,
      },
      {
        target: {},
        review: { tasks: [{}] },
        reason: /Review Task id must be a string/i,
      },
      {
        target: {},
        review: { tasks: [{ ...stateTask, instructions: 42 }] },
        reason: /Review Task instructions must be a string/i,
      },
      {
        target: {},
        review: { sharedContext: 42, tasks: [stateTask] },
        reason: /Shared review context must be a string/i,
      },
      {
        target: {},
        review: {
          tasks: [{ ...stateTask, criteriaSources: [{ reference: "#1", summary: "Rule." }] }],
        },
        reason: /Review Task field criteriaSources is not supported/i,
      },
    ];

    for (const input of inputs) {
      const outcome = await runReview({
        cwd,
        target: input.target as never,
        review: input.review as never,
        reviewers: testReviewers(model),
      });
      expect(outcome).toMatchObject({
        kind: "no-target",
        reason: expect.stringMatching(input.reason),
      });
    }
    expect(git(cwd, "worktree", "list", "--porcelain")).toBe(before);
    expect(mocks.runReviewer).not.toHaveBeenCalled();
  });

  it("rejects target and task cross-field conflicts before workspace creation", async () => {
    const before = git(cwd, "worktree", "list", "--porcelain");
    const inputs = [
      { target: { committed: { to: "HEAD" } }, tasks: [changeTask], reason: /explicit from/i },
      { target: { committed: {} }, tasks: [changeTask], reason: /explicit from/i },
      { target: { workingTree: { from: "HEAD" } }, tasks: [stateTask], reason: /all-state/i },
    ];

    for (const input of inputs) {
      const outcome = await review(cwd, input.target, input.tasks);
      expect(outcome.kind).not.toBe("completed");
      if (outcome.kind !== "completed") expect(outcome.reason).toMatch(input.reason);
    }
    expect(git(cwd, "worktree", "list", "--porcelain")).toBe(before);
    expect(mocks.runReviewer).not.toHaveBeenCalled();
  });

  it("uses captured HEAD as the local change before commit and freezes non-ignored untracked files", async () => {
    writeFileSync(join(cwd, ".gitignore"), "ignored.txt\n");
    git(cwd, "add", ".gitignore");
    git(cwd, "commit", "-m", "ignore fixture");
    const base = git(cwd, "rev-parse", "HEAD");
    writeFileSync(join(cwd, "tracked.txt"), "filesystem\n");
    writeFileSync(join(cwd, "untracked.txt"), "untracked\n");
    writeFileSync(join(cwd, "ignored.txt"), "ignored\n");
    let reviewerCwd = "";
    mocks.runReviewer.mockImplementationOnce(async (invocation) => {
      reviewerCwd = invocation.cwd;
      expect(git(invocation.cwd, "rev-parse", "HEAD")).toBe(base);
      expect(git(invocation.cwd, "diff", "--cached", "--name-only", "HEAD").split("\n")).toEqual([
        "tracked.txt",
        "untracked.txt",
      ]);
      expect(readFileSync(join(invocation.cwd, "untracked.txt"), "utf8")).toBe("untracked\n");
      expect(() => readFileSync(join(invocation.cwd, "ignored.txt"))).toThrow();
      return {
        kind: "success",
        modelId: model.canonicalId,
        reviewerExtensionSetStatus: "active",
        value: { summary: "Done.", findings: [], criteriaCoverage: { status: "complete" } },
      };
    });

    const outcome = await review(cwd, {}, [changeTask]);

    expect(outcome.kind).toBe("completed");
    if (outcome.kind !== "completed") return;
    expect(outcome.details.snapshot.target).toEqual({
      fromCommit: base,
      toCommit: base,
      includeUncommittedChanges: true,
    });
    expect(outcome.details.workspaceReceipt).toMatchObject({
      fromCommit: base,
      toCommit: base,
      includeUncommittedChanges: true,
      expectedWorkspaceHead: base,
      observedWorkspaceHead: base,
      changedPathCount: 2,
    });
    expect(reviewerCwd).not.toBe(cwd);
  });

  it.each(["workingTree", "committed"] as const)(
    "summarizes captured %s changes without changing canonical target evidence",
    async (source) => {
      git(cwd, "config", "diff.renames", "true");
      writeFileSync(join(cwd, "old-name.txt"), "unique rename content\n");
      writeFileSync(join(cwd, "deleted.txt"), "deleted content\n");
      git(cwd, "add", ".");
      git(cwd, "commit", "-m", "change summary baseline");
      const from = git(cwd, "rev-parse", "HEAD");
      git(cwd, "mv", "old-name.txt", "new-name.txt");
      writeFileSync(join(cwd, "tracked.txt"), "modified content\n");
      unlinkSync(join(cwd, "deleted.txt"));
      writeFileSync(join(cwd, "added.txt"), "added content\n");
      if (source === "committed") {
        git(cwd, "add", ".");
        git(cwd, "commit", "-m", "mixed changes");
      }
      const target = source === "workingTree" ? { workingTree: { from } } : { committed: { from } };
      const captured = await resolveReviewSnapshot(cwd, target);

      const outcome = await review(cwd, target, [changeTask, stateTask]);

      expect(outcome.kind).toBe("completed");
      if (outcome.kind !== "completed") return;
      const [changeInvocation, stateInvocation] = mocks.runReviewer.mock.calls.map(
        ([call]) => call,
      );
      expect(changeInvocation.prompt).toContain(
        source === "committed"
          ? "Change summary: 1 modified, 1 added, 1 deleted, 1 detected rename."
          : "Change summary: 1 modified, 2 added, 2 deleted.",
      );
      if (source === "committed") {
        expect(changeInvocation.prompt).toContain('R100 +0 -0 "old-name.txt" -> "new-name.txt"');
      }
      expect(stateInvocation.prompt).not.toContain("Change summary:");
      expect(outcome.details.snapshot).toMatchObject({
        diffHash: captured.diffHash,
        changes: captured.changes,
        stats: captured.stats,
      });
      expect(outcome.details.workspaceReceipt).toMatchObject({
        expectedDiffHash: captured.diffHash,
        observedDiffHash: captured.diffHash,
        changedPathCount: source === "committed" ? 4 : 5,
      });
    },
  );

  it("counts the complete captured inventory when the packet manifest omits paths", async () => {
    for (let index = 0; index < 205; index++) {
      writeFileSync(join(cwd, `added-${String(index).padStart(3, "0")}.txt`), "new content\n");
    }

    const outcome = await review(cwd, {}, [changeTask]);

    expect(outcome.kind).toBe("completed");
    const packet = mocks.runReviewer.mock.calls[0]?.[0].prompt;
    expect(packet).toContain("Change summary: 205 added.");
    expect(packet).toContain("5 additional change(s) omitted");
    // The omission row names the command that lists the rest in the Review Workspace.
    expect(packet).toContain("`git diff --name-status HEAD`");
    // Omitted rows carry no start line, so the row says how to find them in the saved diff.
    expect(packet).toContain("Search the saved target diff for `^diff --git `");
  });

  it("lists every path of a change with long paths below the row bound", async () => {
    // Regression: an 8,000-character budget cut a 154-file change at 102 rows.
    const directory = "src/features/customer-management/customers/components";
    mkdirSync(join(cwd, directory), { recursive: true });
    for (let index = 0; index < 154; index++) {
      writeFileSync(join(cwd, directory, `CustomerDetailPanel${index}.stories.tsx`), "new\n");
    }

    const outcome = await review(cwd, {}, [changeTask]);

    expect(outcome.kind).toBe("completed");
    const packet = mocks.runReviewer.mock.calls[0]?.[0].prompt;
    expect(packet).toContain(`${directory}/CustomerDetailPanel153.stories.tsx`);
    expect(packet).not.toContain("additional change(s) omitted");
  });

  it("warns the Reviewer and the caller when from is not an ancestor of the after commit", async () => {
    const base = initialCommit;
    const mainBranch = git(cwd, "branch", "--show-current");
    git(cwd, "checkout", "-q", "-b", "feature");
    writeFileSync(join(cwd, "feature.txt"), "feature work\n");
    git(cwd, "add", ".");
    git(cwd, "commit", "-m", "feature work");
    git(cwd, "checkout", "-q", mainBranch);
    writeFileSync(join(cwd, "main-only.txt"), "landed on main later\n");
    git(cwd, "add", ".");
    git(cwd, "commit", "-m", "main moves on");
    const mainTip = git(cwd, "rev-parse", "HEAD");
    git(cwd, "checkout", "-q", "feature");

    const diverged = await review(cwd, { committed: { from: mainTip } }, [changeTask]);

    if (diverged.kind !== "completed") throw new Error(`unexpected outcome ${diverged.kind}`);
    // The target stays the exact requested comparison, so main-only work shows as a deletion.
    expect(diverged.details.snapshot.target.fromCommit).toBe(mainTip);
    const packet = mocks.runReviewer.mock.calls[0]?.[0].prompt;
    expect(packet).toContain('D +0 -1 "main-only.txt"');
    expect(packet).toContain(`is not an ancestor of the after state; their merge base is ${base}`);
    expect(packet).toContain(`\`git diff ${base} ${git(cwd, "rev-parse", "HEAD")}\``);
    const report = formatReviewBatch(diverged.details);
    expect(report).toContain(`Target warning: from ${mainTip} is not an ancestor`);
    expect(report).toContain(`merge base ${base}`);
    expect(report).toContain("changing the base needs a fresh review");

    mocks.runReviewer.mockClear();
    const linear = await review(cwd, { committed: { from: base } }, [changeTask]);

    if (linear.kind !== "completed") throw new Error(`unexpected outcome ${linear.kind}`);
    expect(mocks.runReviewer.mock.calls[0]?.[0].prompt).not.toContain("not an ancestor");
    expect(formatReviewBatch(linear.details)).not.toContain("Target warning:");
  });

  it("rejects a full batch with an empty change before workspace creation and permits empty state", async () => {
    const before = git(cwd, "worktree", "list", "--porcelain");
    const emptyChange = await review(cwd, {}, [changeTask]);
    expect(emptyChange).toMatchObject({ kind: "invalid" });
    const reason = emptyChange.kind === "invalid" ? emptyChange.reason : "";
    expect(reason).toContain("requires a non-empty canonical change");
    expect(reason).toContain("the session's working tree has none");
    // An empty working-tree change usually means the work lives in another worktree.
    expect(reason).toContain("committed: { from: <base commit>, to: <branch> }");
    expect(git(cwd, "worktree", "list", "--porcelain")).toBe(before);
    expect(mocks.runReviewer).not.toHaveBeenCalled();

    const emptyState = await review(cwd, {}, [stateTask]);
    expect(emptyState.kind).toBe("completed");
    if (emptyState.kind !== "completed") return;
    expect(emptyState.details.workspaceReceipt.changedPathCount).toBe(0);
    expect(emptyState.details.results[0]).toMatchObject({ mode: "state", status: "completed" });
  });

  it("uses an after-state title for an all-state current filesystem batch", async () => {
    const head = initialCommit;
    writeFileSync(join(cwd, "tracked.txt"), "filesystem state\n");
    const updateTitles: string[] = [];
    let packet = "";
    mocks.runReviewer.mockImplementationOnce(async (invocation) => {
      packet = invocation.prompt;
      return {
        kind: "success",
        modelId: model.canonicalId,
        reviewerExtensionSetStatus: "active",
        value: { summary: "Done.", findings: [], criteriaCoverage: { status: "complete" } },
      };
    });

    const outcome = await runReview({
      cwd,
      target: {},
      review: { tasks: [stateTask] },
      reviewers: testReviewers(model),
      onUpdate: (update) => {
        if (update.details.targetTitle) updateTitles.push(update.details.targetTitle);
      },
    });

    expect(outcome.kind).toBe("completed");
    if (outcome.kind !== "completed") return;
    expect(outcome.details.snapshot.title).toBe("Current filesystem");
    expect(updateTitles).toContain("Current filesystem");
    expect(packet).toContain(`Target: Frozen current filesystem after HEAD ${head}`);
    expect(packet).not.toContain("Filesystem changes");
  });

  it("allows state Review Mode at a root commit but rejects root as a committed change after endpoint", async () => {
    const root = initialCommit;
    const state = await review(cwd, { committed: { to: root } }, [stateTask]);
    expect(state.kind).toBe("completed");
    if (state.kind === "completed") {
      expect(state.details.workspaceReceipt).toMatchObject({
        toCommit: root,
        includeUncommittedChanges: false,
        expectedWorkspaceHead: root,
      });
    }

    const change = await review(cwd, { committed: { from: root, to: root } }, [changeTask]);
    expect(change).toEqual({
      kind: "invalid",
      reason: "A committed change Review Target cannot use a root commit as to.",
    });
  });

  it("recognizes a root commit when its message contains a parent header", async () => {
    git(cwd, "commit", "--amend", "-m", `parent ${"a".repeat(40)}`);

    expect(await isRootCommit(cwd, git(cwd, "rev-parse", "HEAD"))).toBe(true);
  });

  it("accepts a root commit as an explicit change before endpoint", async () => {
    const root = initialCommit;
    writeFileSync(join(cwd, "tracked.txt"), "later\n");
    git(cwd, "commit", "-am", "later");
    const later = git(cwd, "rev-parse", "HEAD");

    const outcome = await review(cwd, { committed: { from: root, to: later } }, [changeTask]);

    expect(outcome.kind).toBe("completed");
  });

  it("fails every Review when the repository has no HEAD", async () => {
    const unborn = mkdtempSync(join(tmpdir(), "supi-review-unborn-"));
    try {
      git(unborn, "init");
      const outcome = await review(unborn, {}, [stateTask]);
      expect(outcome).toEqual({
        kind: "no-target",
        reason: "No HEAD commit found in this repository.",
      });
    } finally {
      rmSync(unborn, { recursive: true, force: true });
    }
  });

  it("uses divergent exact commits from a caller subdirectory", async () => {
    const base = initialCommit;
    git(cwd, "checkout", "-b", "left");
    writeFileSync(join(cwd, "tracked.txt"), "left\n");
    git(cwd, "commit", "-am", "left");
    const left = git(cwd, "rev-parse", "HEAD");
    git(cwd, "checkout", "-b", "right", base);
    writeFileSync(join(cwd, "tracked.txt"), "right\n");
    git(cwd, "commit", "-am", "right");
    const right = git(cwd, "rev-parse", "HEAD");
    git(cwd, "checkout", "left");
    const nested = join(cwd, "packages", "child");
    mkdirSync(nested, { recursive: true });

    mocks.runReviewer.mockImplementationOnce(async (invocation) => {
      expect(git(invocation.cwd, "rev-parse", "HEAD")).toBe(right);
      expect(readFileSync(join(invocation.cwd, "tracked.txt"), "utf8")).toBe("right\n");
      return {
        kind: "success",
        modelId: model.canonicalId,
        reviewerExtensionSetStatus: "active",
        value: { summary: "Done.", findings: [], criteriaCoverage: { status: "complete" } },
      };
    });

    const outcome = await review(nested, { committed: { from: left, to: right } }, [changeTask]);

    expect(outcome.kind).toBe("completed");
    if (outcome.kind === "completed") {
      expect(outcome.details.snapshot.target).toEqual({
        fromCommit: left,
        toCommit: right,
        includeUncommittedChanges: false,
      });
    }
  });

  it("freezes filesystem file-to-directory transitions and binary content", async () => {
    writeFileSync(join(cwd, "shape"), "file\n");
    git(cwd, "add", "shape");
    git(cwd, "commit", "-m", "file shape");
    unlinkSync(join(cwd, "shape"));
    mkdirSync(join(cwd, "shape"));
    writeFileSync(join(cwd, "shape", "child.txt"), "directory\n");
    const binary = Buffer.from([0, 1, 2, 3]);
    writeFileSync(join(cwd, "asset.bin"), binary);

    mocks.runReviewer.mockImplementationOnce(async (invocation) => {
      expect(statSync(join(invocation.cwd, "shape")).isDirectory()).toBe(true);
      expect(readFileSync(join(invocation.cwd, "shape", "child.txt"), "utf8")).toBe("directory\n");
      expect(readFileSync(join(invocation.cwd, "asset.bin"))).toEqual(binary);
      return {
        kind: "success",
        modelId: model.canonicalId,
        reviewerExtensionSetStatus: "active",
        value: { summary: "Done.", findings: [], criteriaCoverage: { status: "complete" } },
      };
    });

    const outcome = await review(cwd, {}, [changeTask]);

    expect(outcome.kind).toBe("completed");
    if (outcome.kind === "completed") {
      expect(outcome.details.snapshot.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ status: "D", path: "shape" }),
          expect.objectContaining({ status: "A", path: "shape/child.txt" }),
          { status: "A", path: "asset.bin", additions: null, deletions: null },
        ]),
      );
    }
  });

  it("maps recovery provenance without changing the original task model or verdict rules", async () => {
    writeFileSync(join(cwd, "tracked.txt"), "changed\n");
    mocks.runReviewer.mockResolvedValueOnce({
      kind: "failed",
      failureCode: "missing-structured-output",
      diagnostics: { lifecycleTrace: { entries: [], droppedCount: 0 }, turns: 2, toolUses: 1 },
      modelId: model.canonicalId,
      reviewerExtensionSetStatus: "active",
      submissionRecovery: {
        status: "exhausted",
        attempts: [
          { modelId: model.canonicalId, outcome: "no-terminal-output" },
          { modelId: "other/recovery", outcome: "model-switch-failed" },
        ],
      },
    });

    const outcome = await runReview({
      cwd,
      target: {},
      review: { tasks: [changeTask] },
      reviewers: testReviewers(model),
      recoveryModelId: "other/recovery",
    });

    expect(outcome.kind).toBe("completed");
    if (outcome.kind !== "completed") return;
    expect(outcome.details.results[0]).toMatchObject({
      status: "failed",
      modelId: model.canonicalId,
      packetHash: expect.any(String),
      submissionRecovery: {
        status: "exhausted",
        attempts: [
          { modelId: model.canonicalId, outcome: "no-terminal-output" },
          { modelId: "other/recovery", outcome: "model-switch-failed" },
        ],
      },
    });
    expect(outcome.details.results[0]).not.toHaveProperty("verdict");
    expect(mocks.runReviewer).toHaveBeenCalledWith(
      expect.objectContaining({ recoveryModelId: "other/recovery" }),
    );
  });

  it("runs mixed modes in one non-empty workspace with mode-specific packets", async () => {
    const base = initialCommit;
    writeFileSync(join(cwd, "tracked.txt"), "changed\n");
    const packets: Record<string, string> = {};
    const workspaces = new Set<string>();
    mocks.runReviewer.mockImplementation(async (invocation) => {
      packets[invocation.task.id] = invocation.prompt;
      workspaces.add(invocation.cwd);
      return {
        kind: "success",
        modelId: model.canonicalId,
        reviewerExtensionSetStatus: "active",
        value: { summary: "Done.", findings: [], criteriaCoverage: { status: "complete" } },
      };
    });

    const outcome = await review(cwd, {}, [changeTask, stateTask]);

    expect(outcome.kind).toBe("completed");
    if (outcome.kind !== "completed") return;
    expect([...workspaces]).toHaveLength(1);
    expect(packets.change).toContain(`Before state: exact commit ${base}.`);
    expect(packets.change).toContain("## Changed files");
    expect(packets.change).toContain("Target diff SHA-256:");
    expect(packets.state).toContain("Review Mode: state");
    expect(packets.state).toContain("staged changes are freeze mechanics, not Target Evidence");
    expect(packets.state).not.toContain("## Changed files");
    expect(packets.state).not.toContain("Target diff SHA-256:");
    expect(outcome.details.results.map((result) => result.mode)).toEqual(["change", "state"]);
  });

  describe("Repository instruction files", () => {
    function commitAll(message: string): string {
      git(cwd, "add", "-A");
      git(cwd, "commit", "-m", message);
      return git(cwd, "rev-parse", "HEAD");
    }

    function sha256(content: string): string {
      return createHash("sha256").update(content, "utf8").digest("hex");
    }

    it("embeds the root file in full and indexes package files with their coverage", async () => {
      const root = "# Root rules\nUse tabs.\n";
      const pkg = "# Package rules\nNo default exports.\nKeep JSDoc.\n";
      mkdirSync(join(cwd, "pkg", "src"), { recursive: true });
      mkdirSync(join(cwd, "other"));
      mkdirSync(join(cwd, "old"));
      writeFileSync(join(cwd, "CLAUDE.md"), root);
      writeFileSync(join(cwd, "pkg", "CLAUDE.md"), "# Before\n");
      writeFileSync(join(cwd, "pkg", "src", "a.ts"), "export const a = 1;\n");
      writeFileSync(join(cwd, "pkg", "src", "b.ts"), "export const b = 1;\n");
      writeFileSync(join(cwd, "other", "CLAUDE.md"), "# Other rules\n");
      writeFileSync(join(cwd, "old", "CLAUDE.md"), "# Old rules\n");
      const from = commitAll("instructions");
      writeFileSync(join(cwd, "pkg", "CLAUDE.md"), pkg);
      writeFileSync(join(cwd, "pkg", "src", "a.ts"), "export const a = 2;\n");
      writeFileSync(join(cwd, "pkg", "src", "b.ts"), "export const b = 2;\n");
      unlinkSync(join(cwd, "old", "CLAUDE.md"));

      const outcome = await review(cwd, {}, [changeTask]);

      expect(outcome.kind).toBe("completed");
      const invocation = mocks.runReviewer.mock.calls[0]?.[0];
      const packet: string = invocation.prompt;
      expect(packet).toContain(`### CLAUDE.md\nSHA-256: ${sha256(root)} · 2 lines`);
      expect(packet).toContain(root);
      // Package files are indexed, not embedded.
      expect(packet).not.toContain("No default exports.");
      expect(packet).toContain(
        `- \`pkg/CLAUDE.md\` · SHA-256 ${sha256(pkg)} · 3 lines · changed in target (M) · covers 3 changed paths`,
      );
      expect(packet).toContain(
        `- \`old/CLAUDE.md\`: deleted in target; \`git show ${from}:old/CLAUDE.md\` shows its before version.`,
      );
      expect(packet).not.toContain("other/CLAUDE.md");
      expect(packet.indexOf("## Repository instructions")).toBeLessThan(packet.indexOf("Task id:"));
      // Only the embedded root file is known to headless Orientation, so it still delivers pkg/.
      expect(invocation.knownInstructionPaths).toEqual(["CLAUDE.md"]);
      expect(invocation.indexedInstructionPaths).toEqual(["pkg/CLAUDE.md"]);
    });

    it("indexes Review Scope instruction files for a state task without change attribution", async () => {
      mkdirSync(join(cwd, "pkg"));
      mkdirSync(join(cwd, "other"));
      writeFileSync(join(cwd, "CLAUDE.md"), "# Root rules\n");
      writeFileSync(join(cwd, "pkg", "AGENTS.md"), "# Package rules\n");
      writeFileSync(join(cwd, "other", "CLAUDE.md"), "# Other rules\n");
      commitAll("instructions");
      writeFileSync(join(cwd, "pkg", "AGENTS.md"), "# Changed package rules\n");

      const outcome = await runReview({
        cwd,
        target: {},
        review: { tasks: [stateTask] },
        scope: { paths: ["pkg"] },
        reviewers: testReviewers(model),
      });

      expect(outcome.kind).toBe("completed");
      const packet: string = mocks.runReviewer.mock.calls[0]?.[0].prompt;
      expect(packet).toContain("# Root rules");
      expect(packet).toMatch(
        /- `pkg\/AGENTS\.md` · SHA-256 [0-9a-f]{64} · 1 line · covers Review Scope `pkg`\n/,
      );
      expect(packet).not.toContain("other/CLAUDE.md");
      expect(packet).not.toContain("changed in target");
    });

    it("gives a state task in a mixed batch only the Review Scope instruction files", async () => {
      mkdirSync(join(cwd, "pkg"));
      mkdirSync(join(cwd, "scoped"));
      writeFileSync(join(cwd, "CLAUDE.md"), "# Root rules\n");
      writeFileSync(join(cwd, "pkg", "CLAUDE.md"), "# Package rules\n");
      writeFileSync(join(cwd, "pkg", "a.ts"), "export const a = 1;\n");
      writeFileSync(join(cwd, "scoped", "CLAUDE.md"), "# Scoped rules\n");
      commitAll("instructions");
      writeFileSync(join(cwd, "pkg", "a.ts"), "export const a = 2;\n");

      const outcome = await runReview({
        cwd,
        target: {},
        review: { tasks: [changeTask, stateTask] },
        scope: { paths: ["scoped"] },
        reviewers: testReviewers(model),
      });

      expect(outcome.kind).toBe("completed");
      const invocations = Object.fromEntries(
        mocks.runReviewer.mock.calls.map(([invocation]) => [invocation.task.id, invocation]),
      );
      expect(invocations.change.prompt).toContain("`pkg/CLAUDE.md`");
      expect(invocations.change.indexedInstructionPaths).toEqual([
        "pkg/CLAUDE.md",
        "scoped/CLAUDE.md",
      ]);
      expect(invocations.state.prompt).not.toContain("pkg/CLAUDE.md");
      expect(invocations.state.prompt).toContain("`scoped/CLAUDE.md`");
      expect(invocations.state.indexedInstructionPaths).toEqual(["scoped/CLAUDE.md"]);
    });

    it.each([true, false])(
      "uses caller inspection rules for a different commit (saved trust: %s)",
      async (saved) => {
        if (saved) new ProjectTrustStore(getAgentDir()).set(cwd, true);
        writeFileSync(join(cwd, "CLAUDE.md"), "# Default rules\n");
        writeFileSync(join(cwd, "RULES.md"), "# Caller rules\n");
        mkdirSync(join(cwd, ".pi", "supi"), { recursive: true });
        const rules = { instructionFileNames: ["RULES.md"], exclude: ["generated/"] };
        writeFileSync(
          join(cwd, ".pi/supi/config.json"),
          JSON.stringify({ "code-intelligence": rules }),
        );
        const from = commitAll("instructions");
        const mainBranch = git(cwd, "branch", "--show-current");
        git(cwd, "checkout", "-q", "-b", "relax");
        writeFileSync(
          join(cwd, ".pi", "supi", "config.json"),
          JSON.stringify({ "code-intelligence": { instructionFileNames: [] } }),
        );
        const to = commitAll("disable instruction files");
        git(cwd, "checkout", "-q", mainBranch);

        const outcome = await runReview({
          cwd,
          target: { committed: { from, to } },
          review: { tasks: [changeTask] },
          reviewers: testReviewers(model),
          projectTrusted: true,
        });

        expect(outcome.kind).toBe("completed");
        const invocation = mocks.runReviewer.mock.calls[0]?.[0];
        expect(invocation.prompt).toContain(saved ? "# Caller rules" : "# Default rules");
        expect(invocation.inspectionConfig).toEqual(
          saved ? rules : { instructionFileNames: ["CLAUDE.md", "AGENTS.md"], exclude: [] },
        );
      },
    );

    it("fails before fan-out and removes the workspace when the root instruction file exceeds the cap", async () => {
      writeFileSync(join(cwd, "CLAUDE.md"), "x".repeat(REVIEW_LIMITS.instructionFileBytes + 1));
      commitAll("huge instructions");
      writeFileSync(join(cwd, "tracked.txt"), "changed\n");
      const before = git(cwd, "worktree", "list", "--porcelain");

      const outcome = await review(cwd, {}, [changeTask]);

      expect(outcome).toMatchObject({
        kind: "invalid",
        reason: expect.stringContaining(
          `Root instruction file CLAUDE.md has ${(REVIEW_LIMITS.instructionFileBytes + 1).toLocaleString("en-US")} bytes`,
        ),
      });
      expect(mocks.runReviewer).not.toHaveBeenCalled();
      expect(git(cwd, "worktree", "list", "--porcelain")).toBe(before);
    });
  });
});
