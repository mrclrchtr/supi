import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { makeCtx } from "@mrclrchtr/supi-test-utils";
import { createOfflineSession } from "@mrclrchtr/supi-test-utils/session";
import { installOfflineIssue } from "../packages/supi-review/__tests__/helpers/offline-issue.ts";
import review from "../packages/supi-review/src/extension.ts";

function prepare(root) {
  const cwd = join(root, "repo");
  const agentDir = join(root, "agent");
  mkdirSync(cwd);
  mkdirSync(join(agentDir, "supi"), { recursive: true });
  const issue = installOfflineIssue(root);
  // This CLI owns the process. Never let a Git hook's environment redirect the fixture commit.
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("GIT_")) delete process.env[key];
  }
  Object.assign(process.env, {
    PATH: `${root}:${process.env.PATH}`,
    TMPDIR: root,
    PI_CODING_AGENT_DIR: agentDir,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  });
  writeFileSync(
    join(agentDir, "supi", "config.json"),
    JSON.stringify({
      review: { agentToolEnabled: true, agentModel: "current", recoveryModel: "disabled" },
    }),
  );
  const git = (...args) => execFileSync("git", args, { cwd, stdio: "pipe" });
  git("init", "-b", "main");
  writeFileSync(join(cwd, "tracked.txt"), "Ready\n");
  git("add", "tracked.txt");
  git(
    "-c",
    "user.name=Preview",
    "-c",
    "user.email=preview@example.org",
    "commit",
    "--no-gpg-sign",
    "-m",
    "Fixture",
  );
  return { cwd, agentDir, issue };
}

function call(name, args) {
  return fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
}

function reviewer(messages) {
  if (messages.at(-1)?.toolName !== "read") return call("read", { path: "tracked.txt" });
  return call("submit_review", {
    summary: "Inspected tracked.txt.",
    findings: [],
    criteriaCoverage: { status: "complete" },
  });
}

function requireReport(data, count) {
  if (!data.complete) throw new Error("agent_result: incomplete background review");
  if (data.results.length !== count)
    throw new Error(`Expected ${count} review tasks, received ${data.results.length}`);
  for (const task of data.results) {
    if (task.verdict !== "pass")
      throw new Error(`${task.taskId}: ${task.failureCode ?? task.verdict ?? task.status}`);
  }
}

function requireOutput(event) {
  if (event.isError) {
    const reason = event.result.content.find((block) => block.type === "text")?.text;
    throw new Error(`${event.toolName} failed: ${reason ?? "no error text"}`);
  }
  if (!event.result.structuredContent)
    throw new Error(`${event.toolName}: missing structuredContent`);
  return event.result.structuredContent;
}

async function run(offline, issue) {
  const tasks = ["Acceptance", "Acceptance", "Output"].map((section, index) => ({
    id: ["spec", "ui", "output"][index],
    mode: "state",
    instructions: "Inspect tracked.txt.",
    sources: [{ githubIssue: "owner/repo#123", section: [section] }],
  }));
  issue.update("# Acceptance\nRequire output.\n# Output\nCheck tracked.txt.\n");
  let collection;
  let followUp = false;
  const completed = new Map();
  const args = new Map();
  const unsubscribe = offline.session.subscribe((event) => {
    if (event.parentToolCallId) return;
    if (event.type === "tool_execution_start") args.set(event.toolCallId, event.args);
    // Pi omits structuredContent from the stored tool result message.
    if (event.type === "tool_execution_end") completed.set(event.toolCallId, event);
  });
  // One shared provider queue: only the parent has review_run results. Consume each
  // event once, even if a completion notice triggers another turn on the same transcript.
  function respond({ messages }) {
    const message = messages.findLast(
      (m) =>
        m.role === "toolResult" && (m.toolName === "review_run" || m.toolName === "agent_result"),
    );
    if (!message) return reviewer(messages);
    const event = completed.get(message.toolCallId);
    if (!event) return fauxAssistantMessage("done");
    completed.delete(message.toolCallId);
    const data = requireOutput(event);
    if (event.toolName === "review_run")
      return call("agent_result", { batchId: data.batchId, wait: true });
    requireReport(data, tasks.length);
    if (!followUp) {
      followUp = true;
      if (data.results.some((task) => !task.conversationId))
        throw new Error("Missing review checkpoint");
      issue.update("# Acceptance\nRequire labeled output.\n# Output\nCheck tracked.txt.\n");
      return call("review_run", {
        mode: "background",
        tasks: data.results.map(({ conversationId }) => ({ continue: { conversationId } })),
      });
    }
    collection = event;
    return fauxAssistantMessage("done");
  }
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    void offline.session.abort();
  }, 30000);
  try {
    // Bound the scripted turns, including retries and notices, without resetting the queue.
    await offline.callTool(
      "review_run",
      { mode: "background", tasks },
      { responses: Array(32).fill(respond) },
    );
    if (timedOut) throw new Error("Offline review timed out after 30s");
    if (!collection)
      throw new Error(
        offline.session.messages.at(-1)?.errorMessage ?? "Missing final agent_result",
      );
    const { toolCallId, toolName, isError, result } = collection;
    return { toolCallId, toolName, isError, result, args: args.get(toolCallId) };
  } finally {
    clearTimeout(timeout);
    unsubscribe();
  }
}

/** Execute the two review rounds once, keeping the registered renderers alive for all widths. */
export async function previewReview(draw) {
  const root = mkdtempSync(join(tmpdir(), "supi-preview-"));
  let offline;
  try {
    console.error(`Temporary preview directory: ${root}`);
    const { cwd, agentDir, issue } = prepare(root);
    initTheme("dark", false);
    const theme = globalThis[Symbol.for("@earendil-works/pi-coding-agent:theme")];
    offline = await createOfflineSession({
      cwd,
      agentDir,
      extensionFactories: [review],
      bindings: { mode: "tui", uiContext: { ...makeCtx().ui, theme } },
    });
    const selection = await run(offline, issue);
    draw({
      selection,
      theme,
      cwd,
      outputPad: 1,
      renderers: offline.resolveToolRenderers(selection.toolName),
    });
  } finally {
    try {
      await offline?.dispose();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}
