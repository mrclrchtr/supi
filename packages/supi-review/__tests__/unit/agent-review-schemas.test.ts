import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { parseSources } from "../../src/review-profile.ts";
import {
  parseRunReviewToolInput,
  runReviewSchema,
} from "../../src/tool/review_run/input-schema.ts";
import { reviewInputSchema, reviewSubmissionSchema } from "../../src/tool/review_run/schemas.ts";

const tasks = [{ id: "spec", instructions: "Check the spec.", mode: "change" }];

interface TaskItemSchema {
  readonly properties?: Record<string, { description?: string; enum?: string[] }>;
  readonly anyOf?: readonly TaskItemSchema[];
}

function freshTaskSchema(schema: unknown): TaskItemSchema {
  const item = (schema as { properties: { tasks: { items: TaskItemSchema } } }).properties.tasks
    .items;
  const fresh = item.properties
    ? item
    : item.anyOf?.find((candidate) => candidate.properties && "mode" in candidate.properties);
  if (!fresh?.properties) throw new Error("Missing fresh Review Task schema.");
  return fresh;
}

describe("agent review schemas", () => {
  it("accepts mixed task sources and canonicalizes issue references without changing headings", () => {
    const file = { path: "rules.md" };
    const issue = { githubIssue: "Example/My_Repo.js#123", section: ["Scope", "Tests"] };
    const whole = { githubIssue: "mona-cat_octo/other#7" };
    const input = { tasks: [{ ...tasks[0], sources: [file, issue, whole] }] };
    expect(Value.Check(runReviewSchema, input)).toBe(true);
    expect(parseRunReviewToolInput(input).tasks).toMatchObject([
      { task: { sources: [file, { ...issue, githubIssue: "example/my_repo.js#123" }, whole] } },
    ]);
    expect(() => parseSources([file, issue])).toThrow(/githubIssue/);
  });

  it("rejects ambiguous selectors and malformed issue sections in the published schema", () => {
    const issue = { githubIssue: "owner/repo#1" };
    for (const source of [
      { ...issue, path: "rules.md" },
      { ...issue, comment: 123 },
      { section: ["Scope"] },
      { ...issue, section: [] },
      { ...issue, section: [" "] },
    ]) {
      expect(Value.Check(runReviewSchema, { tasks: [{ ...tasks[0], sources: [source] }] })).toBe(
        false,
      );
    }
  });

  it("identifies the invalid issue after a valid source", () => {
    const sources = [{ path: "rules.md" }, { githubIssue: "owner/..#1" }];
    expect(() => parseRunReviewToolInput({ tasks: [{ ...tasks[0], sources }] })).toThrow(
      /sources\[1\]\.githubIssue/,
    );
  });

  it("rejects invalid issue references before dispatch", () => {
    for (const githubIssue of [
      "https://github.com/owner/repo/issues/1",
      "owner/../repo#1",
      "owner/..#1",
      "owner/repo#0",
      "owner/repo#01",
      "owner/repo#9007199254740992",
      "owner/repo#1?comment=2",
    ]) {
      const input = { tasks: [{ ...tasks[0], sources: [{ githubIssue }] }] };
      expect(() => parseRunReviewToolInput(input)).toThrow();
    }
  });

  it("publishes explicit working-tree and committed target sources", () => {
    const publishedSchema = JSON.stringify(runReviewSchema);

    expect(publishedSchema).toContain('"target"');
    expect(publishedSchema).toContain('"paths"');
    expect(publishedSchema).toContain('"from"');
    expect(publishedSchema).toContain('"to"');
    expect(publishedSchema).toContain('"workingTree"');
    expect(publishedSchema).toContain('"committed"');
    expect(publishedSchema).toContain("Freeze the current filesystem");
    expect(publishedSchema).toContain("Freeze committed state");
    expect(publishedSchema).not.toContain('"includeUncommittedChanges"');
    expect(publishedSchema).not.toContain('"direct"');
    expect(publishedSchema).not.toContain('"kind"');
    expect(publishedSchema).not.toContain("comparison");
    expect(publishedSchema).not.toContain("currentState");
    expect(publishedSchema).not.toContain("prepared");
    expect(publishedSchema).not.toContain("planId");
    expect(publishedSchema).not.toContain("findingScope");
  });

  it("publishes Review Follow-up selection and pinned-base guidance in the default schema", () => {
    const schema = JSON.stringify(runReviewSchema);

    expect(schema).toContain("Review Follow-up");
    expect(schema).toContain(
      "A Review Follow-up keeps the original change before commit; a different base needs a fresh review.",
    );
    expect(schema).toContain('"continue"');
    expect(schema).toContain('"conversationId"');
    expect(
      Value.Check(runReviewSchema, { tasks: [{ continue: { conversationId: "review-1" } }] }),
    ).toBe(true);
    expect(
      Value.Check(runReviewSchema, {
        tasks: [
          {
            id: "state",
            mode: "state",
            instructions: "Review.",
            continue: { conversationId: "review-1" },
          },
        ],
      }),
    ).toBe(false);
  });

  it("accepts verify only as a standalone saved task selection", () => {
    const verify = { conversationId: "review-1" };
    expect(Value.Check(runReviewSchema, { tasks: [{ verify }] })).toBe(true);
    for (const task of [
      { verify, continue: verify },
      { verify, mode: "change", id: "replacement" },
      { verify: { ...verify, instructions: "Different assignment" } },
      { verify: { ...verify, dispositions: [{ ref: "F1", status: "resolved", reason: "Done" }] } },
    ]) {
      expect(Value.Check(runReviewSchema, { tasks: [task] })).toBe(false);
    }
  });

  it("reports an invalid sibling instead of blaming a valid verification", () => {
    expect(() =>
      parseRunReviewToolInput({
        tasks: [{ verify: { conversationId: "review-1" } }, { id: "missing-mode" }],
      }),
    ).toThrow(/mode is required/);
  });

  it("guides compact inline handoffs without advertising unavailable profiles", () => {
    const schema = JSON.parse(JSON.stringify(runReviewSchema));
    expect(Object.keys(schema.properties)).toEqual([
      "target",
      "paths",
      "secondOpinions",
      "selectedSlots",
      "primaryExecutionId",
      "additionalReviewer",
      "mode",
      "sharedContext",
      "tasks",
    ]);
    expect(Object.keys(freshTaskSchema(schema).properties ?? {})).toEqual([
      "id",
      "instructions",
      "profile",
      "sources",
      "mode",
    ]);
    const sharedContext = schema.properties.sharedContext.description;
    expect(sharedContext).toMatch(/batch-wide.*exclude task-specific/i);
    expect(sharedContext).toMatch(/omit.*any task.*continue.*verify.*resume/i);
    expect(sharedContext).toMatch(/completed, pending, or not checked.*revision/i);
    expect(sharedContext).toMatch(/omit full logs/i);
    const instructions = freshTaskSchema(schema).properties?.instructions.description;
    expect(instructions).toMatch(/known requirement-to-source\/test locations/i);
    expect(instructions).toMatch(/navigation hints, not proof of coverage/i);
    expect(instructions).toMatch(/omit unknown mappings/i);
  });

  it.each([
    { selectedSlots: [] },
    { additionalReviewer: 1 },
    { primaryExecutionId: "id" },
    { mode: "foreground" },
    { tasks: [{ resume: { resumeId: "id" } }] },
  ])("rejects conflicting grouped launch options %j", (conflict) => {
    expect(() =>
      parseRunReviewToolInput({
        tasks,
        target: { committed: { from: "a".repeat(40), to: "b".repeat(40) } },
        secondOpinions: { slots: [1], instructions: "Check changes." },
        ...conflict,
      }),
    ).toThrow();
  });

  it("requires a Review Mode for every task", () => {
    expect(Value.Check(reviewInputSchema, { tasks })).toBe(true);
    expect(
      Value.Check(reviewInputSchema, { tasks: [{ id: "spec", instructions: "Check." }] }),
    ).toBe(false);
    expect(() =>
      parseRunReviewToolInput({ tasks: [{ id: "spec", instructions: "Check." }] }),
    ).toThrow("Review task mode is required: change or state.");
    expect(
      Value.Check(reviewInputSchema, {
        tasks: [{ id: "spec", instructions: "Check.", mode: "change-only" }],
      }),
    ).toBe(false);
  });

  it("accepts omitted and empty targets as the current filesystem", () => {
    const parsed = {
      target: {},
      scope: {},
      scopeProvided: false,
      sharedContextProvided: false,
      tasks: [{ kind: "fresh", task: tasks[0] }],
    };
    expect(parseRunReviewToolInput({ tasks })).toEqual(parsed);
    expect(parseRunReviewToolInput({ target: {}, tasks })).toEqual(parsed);
  });

  it("preserves the explicit committed target source for later endpoint resolution", () => {
    expect(
      parseRunReviewToolInput({
        target: { committed: { from: "topic~1", to: "release" } },
        sharedContext: "Issue #287.",
        tasks,
      }),
    ).toEqual({
      target: { committed: { from: "topic~1", to: "release" } },
      scope: {},
      scopeProvided: false,
      sharedContext: "Issue #287.",
      sharedContextProvided: true,
      tasks: [{ kind: "fresh", task: tasks[0] }],
    });
  });

  it("parses saved Review Follow-up selectors without fresh task fields", () => {
    expect(
      parseRunReviewToolInput({ tasks: [{ continue: { conversationId: " review-1 " } }] }),
    ).toEqual({
      target: {},
      scope: {},
      scopeProvided: false,
      sharedContextProvided: false,
      tasks: [{ kind: "follow-up", conversationId: "review-1" }],
    });
    expect(() => parseRunReviewToolInput({ tasks: [{ continue: {} }] })).toThrow(
      "Invalid review execution input.",
    );
  });

  it("keeps target source objects mutually exclusive and closed", () => {
    expect(
      Value.Check(runReviewSchema, {
        target: { committed: { from: "base", to: "HEAD" } },
        tasks,
      }),
    ).toBe(true);
    expect(
      Value.Check(runReviewSchema, {
        target: { workingTree: { to: "HEAD" } },
        tasks,
      }),
    ).toBe(false);
    expect(
      Value.Check(runReviewSchema, {
        target: { workingTree: {}, committed: {} },
        tasks,
      }),
    ).toBe(false);
    expect(() =>
      parseRunReviewToolInput({ target: { workingTree: {}, committed: {} }, tasks }),
    ).toThrow("Review Target must select at most one of workingTree or committed.");
  });

  it("normalizes and bounds optional batch Review Scope paths", () => {
    expect(
      parseRunReviewToolInput({
        paths: [" ./src/a.ts ", "src/a.ts", "@docs", "docs/"],
        tasks,
      }),
    ).toMatchObject({ scope: { paths: ["src/a.ts", "@docs", "docs"] } });
    expect(() =>
      parseRunReviewToolInput({
        paths: Array.from({ length: 17 }, (_, index) => `src/${index}`),
        tasks,
      }),
    ).toThrow();
    expect(() => parseRunReviewToolInput({ paths: ["../outside"], tasks })).toThrow(/stay inside/i);
  });

  it.each([
    { from: "main" },
    { to: "HEAD" },
    { includeUncommittedChanges: true },
    { comparison: { baseCommit: "main" } },
    { commit: { commit: "HEAD" } },
    { currentState: {} },
    { kind: "working-tree" },
  ])("rejects the flat or old Review Target %o", (target) => {
    expect(() => parseRunReviewToolInput({ target, tasks })).toThrow(
      "Review Target must select a workingTree or committed target object.",
    );
  });

  it.each(["change-only", "boy-scout", "criteria-only"])(
    "rejects the removed Finding Scope value %s",
    (findingScope) => {
      const input = {
        tasks: [{ id: "state", instructions: "Check.", mode: "state", findingScope }],
      };
      expect(Value.Check(reviewInputSchema, input)).toBe(false);
      expect(() => parseRunReviewToolInput(input)).toThrow(
        "Review task findingScope is removed; set mode to change or state.",
      );
    },
  );

  it("rejects the removed direct wrapper", () => {
    expect(() => parseRunReviewToolInput({ direct: { tasks } })).toThrow(
      "Review input must not use the removed direct wrapper.",
    );
  });

  it.each([
    { prepared: { planId: "plan-1" }, tasks },
    { plan: {}, tasks },
    { planId: "plan-1", tasks },
    { draftDecision: {}, tasks },
    { planning: {}, tasks },
    { preparation: {}, tasks },
    { prepare: {}, tasks },
  ])("rejects removed Prepared Review input", (input) => {
    expect(() => parseRunReviewToolInput(input)).toThrow(
      "Review input must not use removed Prepared Review fields.",
    );
  });

  it.each(["criteriaOnly", "scope"])("rejects the removed task policy field %s", (field) => {
    const input = {
      tasks: [{ id: "state", instructions: "Check.", mode: "state", [field]: "criteria-only" }],
    };

    expect(() => parseRunReviewToolInput(input)).toThrow(
      "Review task Finding Scope is removed; set mode to change or state.",
    );
  });

  it("rejects the removed top-level task policy field findingScope", () => {
    expect(() => parseRunReviewToolInput({ findingScope: "change-only", tasks })).toThrow(
      "Review input must not use removed Finding Scope fields.",
    );
  });

  it("points a task-policy value in the top-level mode to the per-task Review Mode", () => {
    expect(() => parseRunReviewToolInput({ mode: "change-only", tasks })).toThrow(
      "review_run mode must be background or foreground; set Review Mode on each task.",
    );
  });

  it.each([
    { target: { workingTree: { from: " " } }, endpoint: "workingTree.from" },
    { target: { committed: { to: " " } }, endpoint: "committed.to" },
  ])(
    "reports a blank Review Target $endpoint before target normalization",
    ({ target, endpoint }) => {
      const input = { target, tasks };

      expect(Value.Check(runReviewSchema, input)).toBe(false);
      expect(() => parseRunReviewToolInput(input)).toThrow(
        `Review Target ${endpoint} must not be blank.`,
      );
    },
  );

  it("rejects paths placed inside the Review Target with a top-level guidance error", () => {
    expect(() => parseRunReviewToolInput({ target: { paths: ["src/a.ts"] }, tasks })).toThrow(
      "Review paths must be a top-level argument, not part of the Review Target.",
    );
    expect(() => parseRunReviewToolInput({ paths: ["src/a.ts"], target: {}, tasks })).not.toThrow();
  });

  it.each([
    { target: { workingTree: { from: "HEAD ^" } }, endpoint: "workingTree.from" },
    { target: { committed: { to: "HEAD\n" } }, endpoint: "committed.to" },
  ])("rejects whitespace inside Review Target $endpoint syntax", ({ target, endpoint }) => {
    expect(() => parseRunReviewToolInput({ target, tasks })).toThrow(
      `Review Target ${endpoint} must not contain whitespace.`,
    );
  });

  it("rejects target and task cross-field conflicts", () => {
    expect(() =>
      parseRunReviewToolInput({
        target: { committed: { to: "HEAD" } },
        tasks,
      }),
    ).toThrow(/explicit from/i);
    expect(() =>
      parseRunReviewToolInput({
        target: { committed: {} },
        tasks,
      }),
    ).toThrow(/explicit from/i);
    expect(() =>
      parseRunReviewToolInput({
        target: { workingTree: { from: "HEAD" } },
        tasks: [{ id: "state", instructions: "Check.", mode: "state" }],
      }),
    ).toThrow(/all-state/i);
  });

  it("rejects a working-tree target with a committed after endpoint", () => {
    expect(() =>
      parseRunReviewToolInput({
        target: { workingTree: { to: "HEAD" } },
        tasks,
      }),
    ).toThrow("Review Target workingTree field to is not supported.");
  });

  it("rejects blank caller and reviewer text in provider-visible schemas", () => {
    expect(
      Value.Check(reviewInputSchema, {
        tasks: [{ id: " ", instructions: "Review.", mode: "change" }],
      }),
    ).toBe(false);
    expect(
      Value.Check(reviewInputSchema, {
        tasks: [{ id: "spec", instructions: " \n", mode: "change" }],
      }),
    ).toBe(false);
    expect(Value.Check(reviewInputSchema, { sharedContext: " \n", tasks })).toBe(false);

    const finding = {
      title: "Finding",
      description: "Evidence.",
      blocksAcceptance: true,
      impact: "high" as const,
      effort: "small" as const,
      confidence: 1,
    };
    expect(Value.Check(reviewSubmissionSchema, { summary: " ", findings: [] })).toBe(false);
    expect(
      Value.Check(reviewSubmissionSchema, {
        summary: "Review finished.",
        findings: [{ ...finding, title: " " }],
      }),
    ).toBe(false);
  });
});
