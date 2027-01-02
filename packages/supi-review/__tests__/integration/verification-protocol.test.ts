import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRunSessionView } from "@mrclrchtr/supi-agent-runtime/api";
import { beforeAll, expect, it } from "vitest";
import { resolveReviewSnapshot } from "../../src/git.ts";
import type { ReviewTaskAssignment } from "../../src/tool/review_run/checkpoint-types.ts";
import { ReviewRecoveryPolicy } from "../../src/tool/review_run/recovery.ts";
import { buildVerificationDelta } from "../../src/tool/review_run/verification-delta.ts";
import { prepareVerification } from "../../src/tool/review_run/verification-protocol.ts";
import { materializeReviewWorkspace } from "../../src/workspace/review-workspace.ts";
import { git } from "../helpers/git.ts";
import { finding } from "../helpers/review-fixtures.ts";
import { reviewerModel } from "../helpers/review-pilot.ts";
import { submissionArguments } from "../helpers/submission-arguments.ts";

const decision = "Product owner permits manual paging for this release.";
const targets = [
  {
    reference: "F1",
    carried: false,
    finding: finding("Unbounded rendering", { blocksAcceptance: true }),
  },
  {
    reference: "F3",
    carried: true,
    previousExplanation: "Missing keyboard spec",
    finding: finding("Keyboard navigation"),
  },
];
const claim = { ref: "F1", status: "fixed" as const, reason: "Bounded the rendered list." };

async function freeze(cwd: string) {
  git(cwd, "init");
  git(cwd, "config", "user.email", "test@example.com");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "config", "core.hooksPath", "/dev/null");
  writeFileSync(
    join(cwd, "validate.ts"),
    "export const valid = rows => rows.every(row => row.quantity > 0);\n",
  );
  writeFileSync(join(cwd, "limit.ts"), "export const limit = 10;\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "A");
  writeFileSync(join(cwd, "limit.ts"), "export const limit = Infinity;\n");
  writeFileSync(
    join(cwd, "modal.ts"),
    "import { valid } from './validate';\nexport const modal = rows => [rows, valid(rows)];\n",
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "B");
  const prior = await resolveReviewSnapshot(cwd, { committed: { from: "HEAD^" } });
  const assignment: ReviewTaskAssignment = {
    task: { id: "spec", mode: "change", instructions: "Check quantities and list bounds." },
    sharedContext: decision,
    scope: {},
    repositoryRoot: prior.repositoryRoot,
    requestedTarget: prior.requestedTarget,
    resolvedTarget: prior.target,
    criteriaDigest: "a".repeat(64),
  };
  writeFileSync(
    join(cwd, "modal.ts"),
    "import { valid } from './validate';\nexport const modal = rows => { const page = rows.slice(0,10); return [page, valid(page)]; };\n",
  );
  writeFileSync(join(cwd, "limit.ts"), "export const limit = 10;\n");
  const snapshot = await resolveReviewSnapshot(cwd, { workingTree: { from: "HEAD^" } });
  const workspace = await materializeReviewWorkspace(snapshot);
  const criteriaIdentity = {
    files: [],
    packaged: [],
    instructionFiles: { indexed: [], deleted: [] },
  };
  const evidence = await buildVerificationDelta({
    assignment,
    snapshot,
    workspace,
    criteriaIdentity,
    predecessor: {
      assignment,
      criteriaIdentity: {
        ...criteriaIdentity,
        packaged: [{ path: "old.md", sha256: "c".repeat(64) }],
      },
      round: {
        target: prior.target,
        matchesCommit: true,
        diffHash: prior.diffHash,
        lastFullCheckpointId: "full-B",
      },
    },
  });
  if (evidence.kind !== "ready") throw new Error(evidence.reason);
  return {
    workspace,
    input: {
      assignment,
      evidence,
      model: reviewerModel,
      cwd: workspace.cwd,
      context: { entries: [], leafId: null },
      workspace: { dependencyBootstrapRan: false },
      targets,
      dispositions: [claim],
    },
  };
}

let fixture: Awaited<ReturnType<typeof freeze>>;
beforeAll(async () => {
  const cwd = mkdtempSync(join(tmpdir(), "verification-protocol-"));
  fixture = await freeze(cwd);
  return async () => {
    await fixture.workspace.release();
    rmSync(cwd, { recursive: true, force: true });
  };
});

function read(path: string) {
  return [
    {
      role: "assistant",
      content: [{ type: "toolCall", id: path, name: "read", arguments: { path } }],
    },
    {
      role: "toolResult",
      toolCallId: path,
      toolName: "read",
      isError: false,
      content: [{ type: "text", text: readFileSync(join(fixture.workspace.cwd, path), "utf8") }],
    },
  ];
}

const complete = {
  summary: "Rendering is bounded.",
  findings: [],
  criteriaCoverage: { status: "complete" },
  coverage: {
    status: "complete",
    checked: "Modal, validation and keyboard flow",
    excluded: "Unrelated exports",
  },
  reconciliation: [
    { reference: "F1", disposition: "resolved", explanation: "Render uses a ten-row page." },
    {
      reference: "F3",
      disposition: "not_applicable",
      explanation: "No keyboard requirement applies.",
    },
  ],
};

function reviewer(options: Partial<Parameters<typeof prepareVerification>[0]> = {}) {
  const prepared = prepareVerification({ ...fixture.input, ...options });
  const messages = [
    { role: "user", content: prepared.packet.prompt },
    ...read("modal.ts"),
    ...read("validate.ts"),
  ];
  const { tool } = prepared.submissionTools(() => messages as AgentRunSessionView["messages"]);
  const send = (args: unknown) =>
    tool.execute("submit", args as never, undefined, undefined, {} as never);
  return { ...prepared, send, tool };
}

it.each([true, false])(
  "accepts corrected verification coverage with strict support: %s",
  async (strict) => {
    for (const findings of [[], [finding("New regression")]]) {
      const { tool, send } = reviewer();
      const submit = (coverage: Record<string, unknown> | null) =>
        send(
          submissionArguments(tool, strict, {
            ...complete,
            coverage,
            findings: findings.map((item) => (strict ? { ...item, location: null } : item)),
            ...(strict && {
              criteriaCoverage: { status: "complete", reason: null },
              reconciliation: complete.reconciliation.map((entry) => ({
                ...entry,
                currentFinding: null,
                authorization: null,
                unchanged: null,
              })),
              reopened: null,
              blockerLinks: null,
            }),
          }),
        );
      if (strict)
        await expect(submit(null)).rejects.toThrow(/Invalid verification submission.*coverage/i);
      await expect(submit({ ...complete.coverage, reason: "Not applicable" })).rejects.toThrow(
        /reason/i,
      );
      const result = await submit({ ...complete.coverage, ...(strict && { reason: null }) });
      expect(result.details).toMatchObject({ assessment: "verification", findings });
    }
  },
);

it("retains the unchanged signal only on an open verification link", async () => {
  const advisory = { ...targets[1], carried: false };
  const { send } = reviewer({ targets: [targets[0], advisory] });
  const [resolved, previous] = complete.reconciliation;
  await expect(
    send({ ...complete, reconciliation: [{ ...resolved, unchanged: true }, previous] }),
  ).rejects.toThrow(/unchanged/i);
  const open = {
    ...previous,
    disposition: "open",
    currentFinding: 1,
    unchanged: true,
    explanation: "Paging changes the row count but not keyboard event handling.",
  };
  const { details } = await send({
    ...complete,
    findings: [advisory.finding],
    reconciliation: [resolved, open],
  });
  expect(details).toMatchObject({
    reconciliation: [resolved, { ...open, finding: advisory.finding }],
    findings: [advisory.finding],
  });
});

it("limits cross-task attribution hints to sibling corrections and keeps reconciliation local", async () => {
  const relatedFixes = [finding("Do not truncate the order total")];
  expect(reviewer({ relatedFixes }).packet.prompt).not.toContain(relatedFixes[0].title);
  const { packet, send } = reviewer({
    relatedFixes,
    evidence: { ...fixture.input.evidence, sameParent: true },
  });
  expect(packet.prompt).toContain(relatedFixes[0].title);
  const result = await send(complete);
  expect(result.details).toMatchObject({ reconciliation: complete.reconciliation });
});

it("retains a regression at the unchanged validator when pagination hides invalid off-page quantities", async () => {
  const { packet, send } = reviewer();
  for (const fact of [
    fixture.input.evidence.delta.fromCommit,
    fixture.input.assignment.resolvedTarget.fromCommit!,
    "modal.ts",
    "old.md",
    claim.reason,
    decision,
    "Missing keyboard spec",
  ])
    expect(packet.prompt).toContain(fact);
  const regression = finding("Off-page invalid quantity passes", {
    description:
      "valid checks only the supplied rows. modal now passes the first ten, hiding an invalid eleventh row.",
    location: { path: "validate.ts", startLine: 1 },
    blocksAcceptance: true,
  });
  const submission = { ...complete, findings: [regression] };
  await expect(send(submission)).rejects.toThrow(/blocker/i);
  const link = {
    currentFinding: 1,
    basis: "fix",
    explanation: "The pagination fix changes the rows passed to validation.",
  };
  await expect(send({ ...submission, blockerLinks: [{ ...link, basis: "F99" }] })).rejects.toThrow(
    /F99/,
  );
  const { details } = await send({ ...submission, blockerLinks: [link] });
  expect(details).toMatchObject({
    findings: [{ description: expect.stringContaining(link.explanation) }],
  });
  expect(details).toMatchObject({
    assessment: "verification",
    outcome: "issues",
    findings: [{ ...regression, description: expect.stringContaining(regression.description) }],
    findingCounts: { blocking: 1 },
  });
  expect(details).not.toHaveProperty("verdict");
  const prior = {
    reference: "F2",
    disposition: "accepted" as const,
    explanation: "Previously accepted",
    authorization: decision,
    finding: {
      ...regression,
      description: `${regression.description}\nBlocker basis (fix): ${link.explanation}`,
    },
  };
  await expect(
    reviewer({ accepted: [prior] }).send({ ...submission, blockerLinks: [link] }),
  ).rejects.toThrow(/evidence/i);
});

it("distinguishes missing criteria, incomplete inspection, and unbounded impact without dropping obligations", async () => {
  const criteria = reviewer();
  const missing = await criteria.send({
    ...complete,
    criteriaCoverage: { status: "incomplete", reason: "Missing spec" },
  });
  expect(missing.details).toMatchObject({
    outcome: "incomplete",
    coverage: complete.coverage,
    criteriaCoverage: { status: "incomplete", reason: "Missing spec" },
  });

  const gap = reviewer();
  const carried = {
    ...complete.reconciliation[1],
    disposition: "unverified",
    explanation: "Cannot establish keyboard coverage",
  };
  const reconciliation = [complete.reconciliation[0], carried];
  await expect(
    gap.send({ ...complete, reconciliation: reconciliation.slice(0, 1) }),
  ).rejects.toThrow(/F3/);
  await expect(
    gap.send({ ...complete, reconciliation: [...reconciliation, carried] }),
  ).rejects.toThrow(/duplicate/);
  const unresolved = await gap.send({ ...complete, reconciliation });
  expect(unresolved.details).toMatchObject({
    outcome: "incomplete",
    obligations: [{ reference: "F3", explanation: carried.explanation }],
  });

  for (const [status, outcome] of [
    ["incomplete", "incomplete"],
    ["unbounded", "full_review_required"],
  ]) {
    const { send } = reviewer();
    const coverage = { ...complete.coverage, status };
    await expect(send({ ...complete, coverage })).rejects.toThrow(/reason/i);
    const result = await send({
      ...complete,
      coverage: { ...coverage, reason: "Dynamic callers unknown" },
    });
    expect(result.details).toMatchObject({
      outcome,
      coverage: { status, reason: "Dynamic callers unknown" },
    });
  }
});

it("rejects ambiguous caller claims and never treats an unsupported decision as authority", async () => {
  const request = { ...claim, status: "accepted" as const, reason: "I approve this." };
  for (const dispositions of [
    [claim, request],
    [{ ...request, ref: "F2" }],
    [{ ...claim, reason: " " }],
  ]) {
    expect(() => prepareVerification({ ...fixture.input, dispositions })).toThrow();
  }
  const { send, packet } = reviewer({ dispositions: [request] });
  expect(packet.prompt).toContain(request.reason);
  const accepted = {
    reference: "F1",
    disposition: "accepted",
    explanation: "Manual paging remains necessary.",
  };
  const accept = (entry: unknown) =>
    send({ ...complete, reconciliation: [entry, complete.reconciliation[1]] });
  await expect(accept(accepted)).rejects.toThrow(/authorization/i);
  await expect(
    accept({ ...accepted, authorization: fixture.input.assignment.task.instructions }),
  ).rejects.toThrow();
  const approval = { by: "Product owner", quote: decision };
  await expect(
    accept({
      ...accepted,
      authorization: { ...approval, quote: fixture.input.assignment.task.instructions },
    }),
  ).rejects.toThrow(/authorization/i);
  await expect(
    accept({ ...accepted, authorization: { ...approval, quote: request.reason } }),
  ).rejects.toThrow(/authorization/i);
  await expect(
    accept({ ...accepted, authorization: approval, currentFinding: 1 }),
  ).rejects.toThrow();
  await expect(accept({ ...accepted, authorization: approval, unchanged: true })).rejects.toThrow(
    /unchanged/i,
  );
  const result = await accept({ ...accepted, authorization: approval });
  expect(result.details).toMatchObject({
    outcome: "verified",
    findingCounts: { total: 0 },
    reconciliation: [
      { ...accepted, authorization: decision, finding: targets[0].finding },
      complete.reconciliation[1],
    ],
  });
});

it("keeps accepted limitations closed unless new evidence links one to a current finding", async () => {
  const prior = {
    reference: "F2",
    disposition: "accepted" as const,
    explanation: "Manual navigation is sufficient.",
    authorization: decision,
    finding: finding("No jump to page", { blocksAcceptance: true }),
  };
  const { packet, send } = reviewer({ accepted: [prior] });
  expect(packet.prompt).toContain(prior.explanation);
  await expect(send({ ...complete, findings: [prior.finding] })).rejects.toThrow(/evidence/i);
  const unchanged = await send(complete);
  expect(unchanged.details).toMatchObject({
    outcome: "verified",
    accepted: [prior],
    reconciliation: complete.reconciliation,
  });

  const next = reviewer({ accepted: [prior] });
  const changed = {
    ...complete,
    findings: [
      finding("Manual navigation no longer reaches invalid entries", { blocksAcceptance: true }),
    ],
  };
  const reopen = {
    reference: "F2",
    currentFinding: 1,
    newEvidence: "Pagination hides errors past the first page.",
  };
  for (const entry of [
    { ...reopen, newEvidence: " " },
    { ...reopen, currentFinding: 2 },
    { ...reopen, reference: "F1" },
  ]) {
    await expect(next.send({ ...changed, reopened: [entry] })).rejects.toThrow();
  }
  const reconsidered = await next.send({ ...changed, reopened: [reopen] });
  expect(reconsidered.details).toMatchObject({
    outcome: "issues",
    accepted: [],
    reopened: [reopen],
  });
});

it("rechecks current evidence at submission recovery even if a restored call reused the pending id", async () => {
  const { packet, invocation, submissionTools } = prepareVerification(fixture.input);
  const marker = { role: "user", content: packet.prompt };
  const historical = [
    marker,
    ...read("modal.ts"),
    { role: "assistant", content: [{ type: "toolCall", id: "submit", name: "submit_review" }] },
  ];
  for (const retained of [false, true]) {
    const messages = [...historical, marker, ...read("modal.ts")];
    const session = { messages } as unknown as AgentRunSessionView;
    const { terminal, submission, tool } = submissionTools(() => session.messages);
    const recovery = new ReviewRecoveryPolicy({
      invocation: { ...invocation, model: reviewerModel },
      terminal,
      submission,
      requestedThinkingLevel: "low",
    });
    const step = await recovery.continuation.resolveNext({
      session,
      initialFailureCode: "missing-completion",
      nextTurn: 1,
    });
    expect(step?.activeTools).toEqual(["submit_review", "decline_review_recovery"]);
    if (!retained) messages.splice(historical.length + 1);
    const result = await tool.execute(
      "submit",
      complete as never,
      undefined,
      undefined,
      {} as never,
    );
    if (retained) expect(submission.value?.outcome).toBe("verified");
    else {
      expect(result).toMatchObject({
        isError: true,
        terminate: true,
        details: { reason: "missing-target-evidence" },
      });
      expect(submission.value).toBeUndefined();
    }
  }
});

it("credits a restored file only if it changed relative to the direct predecessor", async () => {
  const { packet, submissionTools } = prepareVerification(fixture.input);
  for (const path of ["validate.ts", "limit.ts"]) {
    const messages = [{ role: "user", content: packet.prompt }, ...read(path)];
    const { tool } = submissionTools(() => messages as AgentRunSessionView["messages"]);
    const result = await tool.execute(
      "submit",
      complete as never,
      undefined,
      undefined,
      {} as never,
    );
    expect(result.details).toMatchObject(
      path === "limit.ts" ? { outcome: "verified" } : { reason: "missing-target-evidence" },
    );
  }
});

it("counts the packet's exact predecessor diff but not a different Git comparison", async () => {
  const { packet, submissionTools } = prepareVerification(fixture.input);
  const command = `git diff --cached ${fixture.input.evidence.delta.fromCommit} --`;
  expect(packet.prompt).toContain(command);
  for (const comparison of [
    command.replace(fixture.input.evidence.delta.fromCommit, "HEAD"),
    command,
  ]) {
    const output = git(fixture.workspace.cwd, ...comparison.split(" ").slice(1));
    const messages = [
      { role: "user", content: packet.prompt },
      {
        role: "assistant",
        content: [
          { type: "toolCall", id: "diff", name: "bash", arguments: { command: comparison } },
        ],
      },
      {
        role: "toolResult",
        toolName: "bash",
        toolCallId: "diff",
        isError: false,
        content: [{ type: "text", text: output }],
      },
    ];
    const { tool } = submissionTools(() => messages as AgentRunSessionView["messages"]);
    const result = await tool.execute(
      "submit",
      complete as never,
      undefined,
      undefined,
      {} as never,
    );
    expect(result.details).toMatchObject(
      comparison === command ? { outcome: "verified" } : { reason: "missing-target-evidence" },
    );
  }
});
