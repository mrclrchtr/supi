import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { formatReviewIndicator, summarizeReviewBranch } from "../../src/indicator/state.ts";

const completed = (verdict: string) => ({ taskId: verdict, status: "completed", verdict });
const batch = (results: unknown[], extra: Record<string, unknown> = {}) => ({
  kind: "review-batch",
  results,
  ...extra,
});

const toolResult = (toolName: string, details: unknown) =>
  ({ type: "message", message: { role: "toolResult", toolName, details } }) as SessionEntry;

const verification = (outcome: string) => ({
  taskId: outcome,
  status: "completed",
  assessment: "verification",
  outcome,
});

function footer(branch: SessionEntry[]) {
  const { latest } = summarizeReviewBranch(branch);
  return latest ? formatReviewIndicator({ kind: "latest", counts: latest }) : "";
}

describe("summarizeReviewBranch", () => {
  it("keeps partial escalation visible through final collection without counting it as a verdict", () => {
    const escalation = verification("full_review_required");
    const partial = toolResult(
      "agent_result",
      batch([escalation], {
        batchId: "b1",
        complete: false,
        tasks: [],
        delivery: [{ taskId: escalation.taskId, status: "new" }],
      }),
    );
    expect(summarizeReviewBranch([partial]).collected.size).toBe(0);
    expect(footer([partial])).toContain("full review required");
    const report = toolResult(
      "agent_result",
      batch([escalation, completed("pass"), verification("issues")], {
        batchId: "b1",
        complete: true,
        delivery: [
          { taskId: escalation.taskId, status: "repeat" },
          { taskId: "pass", status: "new" },
          { taskId: "issues", status: "new" },
        ],
      }),
    );
    const line = footer([partial, report]);
    expect(line).toContain("partial");
    expect(line).toContain("full review required");
    expect(line).toContain("issues");
    expect(line).not.toContain("✗");
    expect(line).toContain("✓1");
    expect(summarizeReviewBranch([partial, report]).collected.has("b1")).toBe(true);
  });

  it("never rewinds a foreground verification to a repeated full pass", () => {
    const collection = (status: string) =>
      toolResult(
        "agent_result",
        batch([completed("pass")], {
          batchId: "b1",
          complete: true,
          delivery: [{ taskId: "pass", status }],
        }),
      );
    const line = footer([
      collection("new"),
      toolResult("review_run", batch([verification("verified"), verification("incomplete")])),
      collection("repeat"),
    ]);
    expect(line).toContain("partial");
    expect(line).toContain("verified");
    expect(line).toContain("incomplete");
    expect(line).not.toContain("✓");
  });

  it("reads review_run and agent_result results and keeps the latest Review with a Task Verdict", () => {
    const summary = summarizeReviewBranch([
      toolResult("review_run", batch([completed("issues"), completed("pass")])),
      toolResult(
        "agent_result",
        batch([completed("pass_with_findings")], { batchId: "b1", complete: true }),
      ),
      // A partial collection, a canceled Review, and other tools' results do not count.
      toolResult("agent_result", batch([completed("issues")], { batchId: "b2", complete: false })),
      toolResult("review_run", batch([{ taskId: "x", status: "canceled" }])),
      toolResult("agent_result", { batchId: "b3", complete: true }),
    ]);
    expect(summary.latest).toEqual({ pass_with_findings: 1 });
    expect([...summary.collected]).toEqual(["b1"]);
  });
});
