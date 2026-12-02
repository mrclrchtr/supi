import { describe, expect, it } from "vitest";
import { sessionTasks } from "../agent-run-routing.mjs";

const work =
  "Find where the session controller restores checkpoints and explain the order of steps.";
const run = (id, tasks) => ({
  timestamp: "2026-12-01T10:00:00Z",
  message: {
    role: "assistant",
    content: [{ type: "toolCall", id, name: "agent_run", arguments: { tasks } }],
  },
});
const result = (toolName, text) => ({
  message: { role: "toolResult", toolName, content: [{ type: "text", text }] },
});
const section = (taskId, body) =>
  `## ${taskId} (profile: explore) — completed\nConversation: c\n${body}\n`;

describe("sessionTasks", () => {
  it("joins background results from a later agent_result to the latest task with that id", () => {
    const tasks = sessionTasks([
      run("1", [{ id: "a", new: { profile: "explore" }, instructions: work }]),
      result("agent_run", section("a", "first answer")),
      run("2", [
        { id: "a", new: { profile: "explore" }, instructions: work },
        { id: "b", new: { profile: "general" }, instructions: work },
      ]),
      result("agent_run", "Background batch x started."),
      result("agent_result", section("a", "second answer") + section("b", "third answer")),
    ]);

    expect(tasks.map((task) => [task.taskId, task.profile, task.result?.split("\n")[2]])).toEqual([
      ["a", "explore", "first answer"],
      ["a", "explore", "second answer"],
      ["b", "general", "third answer"],
    ]);
  });

  it("marks follow-ups and smoke-test probes", () => {
    const [followUp, probe, real] = sessionTasks([
      run("1", [
        { id: "f", continue: { conversationId: "c" }, instructions: work },
        { id: "p", new: { profile: "general" }, instructions: "Say ok." },
        { id: "r", new: { profile: "general" }, instructions: work },
      ]),
    ]);

    expect([followUp.followUp, probe.probe, real.followUp, real.probe]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});
