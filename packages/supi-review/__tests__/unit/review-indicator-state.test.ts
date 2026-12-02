import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { summarizeReviewBranch } from "../../src/indicator/state.ts";

const completed = (verdict: string) => ({ taskId: verdict, status: "completed", verdict });
const batch = (results: unknown[], extra: Record<string, unknown> = {}) => ({
  kind: "review-batch",
  results,
  ...extra,
});

const toolResult = (toolName: string, details: unknown) =>
  ({ type: "message", message: { role: "toolResult", toolName, details } }) as SessionEntry;
const commandMessage = (details: unknown) =>
  ({ type: "custom_message", customType: "supi-review", details }) as SessionEntry;

describe("summarizeReviewBranch", () => {
  it("reads every Review surface and keeps the latest Review with a Task Verdict", () => {
    const summary = summarizeReviewBranch([
      commandMessage(batch([completed("pass")])),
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

  it("restores the command result when it is the latest Review", () => {
    const summary = summarizeReviewBranch([
      toolResult("review_run", batch([completed("pass")])),
      commandMessage(batch([completed("incomplete"), completed("issues")])),
    ]);
    expect(summary.latest).toEqual({ incomplete: 1, issues: 1 });
  });
});
