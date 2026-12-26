import { SessionManager } from "@earendil-works/pi-coding-agent";
import { controlledUsage } from "@mrclrchtr/supi-test-utils/background";
import { expect, it } from "vitest";
import { captureInspectionResume } from "../../src/tool/review_run/inspection-resume.ts";
import type { ReviewerInvocation } from "../../src/types.ts";

const invocation = { cwd: "/repo", prompt: "Inspect the target" } as ReviewerInvocation;

function inspection() {
  const manager = SessionManager.inMemory(invocation.cwd);
  manager.appendMessage({ role: "user", content: invocation.prompt, timestamp: 1 });
  function request(ids: string[], stopReason: "toolUse" | "aborted" | "error" = "toolUse") {
    manager.appendMessage({
      role: "assistant",
      content: ids.map((id) => ({ type: "toolCall", id, name: "read", arguments: { path: id } })),
      api: "openai-completions",
      provider: "test",
      model: "model",
      usage: controlledUsage,
      stopReason,
      timestamp: 2,
    });
  }
  function deliver(toolCallId: string) {
    return manager.appendMessage({
      role: "toolResult",
      toolCallId,
      toolName: "read",
      content: [{ type: "text", text: `Evidence: ${toolCallId}` }],
      isError: false,
      timestamp: 3,
    });
  }
  const context = () => ({ entries: [...manager.getEntries()], leafId: manager.getLeafId() });
  return { manager, request, deliver, context };
}

it("retains complete parallel reads but drops the entire interrupted group and aborted turn", () => {
  const { request, deliver, context } = inspection();
  request(["a", "b"]);
  deliver("b");
  deliver("a");
  const complete = context();
  request(["c", "d"]);
  deliver("c");
  request([], "aborted");
  expect(captureInspectionResume(invocation, context())?.context).toEqual(complete);
});

it("ignores an earlier errored assistant turn with partial calls during provider replay", () => {
  const { request, deliver, context } = inspection();
  request(["unfinished"], "error");
  request(["read"]);
  deliver("read");
  expect(captureInspectionResume(invocation, context())?.context).toEqual(context());
});

it("rejects a group that loses a result in the projected inspection history", () => {
  const { manager, request, deliver, context } = inspection();
  request(["a", "b"]);
  deliver("a");
  manager.appendContextEdit(deliver("b"), null);
  expect(captureInspectionResume(invocation, context())).toBeUndefined();
});
