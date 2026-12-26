import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  type Model,
  type Provider,
} from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { AgentRunRegistry } from "@mrclrchtr/supi-agent-runtime/api";
import {
  configureDebugRegistry,
  getDebugEvents,
  subscribeDebugPersistence,
} from "@mrclrchtr/supi-core/debug";
import { afterEach, expect, it, vi } from "vitest";
import { runReviewer } from "../../src/tool/review_run/runner.ts";
import type { ReviewModelSelection, ReviewSnapshot } from "../../src/types.ts";

const model: Model<"openai-completions"> = {
  id: "context-reviewer",
  name: "Context reviewer",
  provider: "context-test",
  api: "openai-completions",
  baseUrl: "https://unused.example",
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 100_000,
  maxTokens: 2_000,
};
const reviewerModel: ReviewModelSelection = {
  canonicalId: `${model.provider}/${model.id}`,
  model,
  provider: model.provider,
  id: model.id,
  label: model.name,
  isCurrent: true,
};
const tokens = (input: number, output: number) => ({
  input,
  output,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input + output,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});
const taskUsage = tokens(10, 5);
const retrospectiveUsage = tokens(60, 39);
let cwd: string | undefined;
let detach: (() => void) | undefined;
const registry = new AgentRunRegistry();
afterEach(async () => {
  await registry.clear();
  detach?.();
  detach = undefined;
  configureDebugRegistry({ enabled: false, agentRunRetrospectivesEnabled: false });
  vi.unstubAllEnvs();
  if (cwd) await rm(cwd, { recursive: true, force: true });
  cwd = undefined;
});

async function repository(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "supi-review-context-"));
  cwd = root;
  vi.stubEnv("PI_CODING_AGENT_DIR", join(root, "agent"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "core.hooksPath", "/dev/null");
  git("config", "commit.gpgsign", "false");
  await writeFile(join(root, "source.ts"), "export const source = 1;\n");
  git("add", "source.ts");
  git("commit", "-m", "base");
  return root;
}

function snapshot(root: string): ReviewSnapshot {
  return {
    repositoryRoot: root,
    requestedTarget: {},
    target: {
      toCommit: "a".repeat(40),
      includeUncommittedChanges: true,
    },
    title: "Current filesystem",
    changes: [],
    diffHash: "b".repeat(64),
    stats: { files: 0, additions: 0, deletions: 0 },
  };
}

function message(
  content: AssistantMessage["content"],
  stopReason: AssistantMessage["stopReason"],
  usage = taskUsage,
): AssistantMessage {
  return {
    role: "assistant",
    content,
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage,
    stopReason,
    timestamp: Date.now(),
  };
}

function submission(id: string, summary: string): AssistantMessage {
  return message(
    [
      {
        type: "toolCall",
        id,
        name: "submit_review",
        arguments: { summary, findings: [], criteriaCoverage: { status: "complete" } },
      },
    ],
    "toolUse",
  );
}

function providerFor(streamSimple: Provider["streamSimple"]): {
  getProvider: () => Provider;
  getProviderAuth: () => Promise<{ auth: { apiKey: string } }>;
} {
  const provider: Provider = {
    id: model.provider,
    name: "Test",
    auth: { apiKey: { name: "Test", resolve: async () => ({ auth: { apiKey: "test" } }) } },
    getModels: () => [model],
    stream: () => createAssistantMessageEventStream(),
    streamSimple,
  };
  return {
    getProvider: () => provider,
    getProviderAuth: async () => ({ auth: { apiKey: "test" } }),
  };
}

it.each([
  { scenario: "resuming", resume: true, submitAt: 4, timeoutMs: 10_000, nudges: 1 },
  { scenario: "still inspecting", submitAt: 4, timeoutMs: 10_000, nudges: 1 },
  { scenario: "submitting at the threshold", submitAt: 2, timeoutMs: 10_000, nudges: 0 },
  { scenario: "submitting early", submitAt: 1, timeoutMs: 10_000, nudges: 0 },
  { scenario: "primary review", submitAt: 4, timeoutMs: undefined, nudges: 0 },
])("delivers $nudges reminders when $scenario", async ({ submitAt, timeoutMs, nudges, resume }) => {
  const root = await repository();
  const userMessagesPerRequest: number[] = [];
  const manager = SessionManager.inMemory(root);
  const packetEntryId = manager.appendMessage({
    role: "user",
    content: "Inspect the source.",
    timestamp: 1,
  });
  const context = { entries: manager.getEntries(), leafId: packetEntryId };
  const onReminderDelivered = vi.fn();
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  try {
    const providerAuthority = providerFor((_model, context) => {
      const turn = userMessagesPerRequest.push(
        context.messages.filter((entry) => entry.role === "user").length,
      );
      const stream = createAssistantMessageEventStream();
      if (turn === 1) vi.advanceTimersByTime(7999);
      if (turn === 2) vi.advanceTimersByTime(1);
      if (turn > submitAt) {
        const done = message([{ type: "text", text: "Unexpected request" }], "stop");
        queueMicrotask(() => stream.push({ type: "done", reason: "stop", message: done }));
        return stream;
      }
      const inspect = turn < submitAt;
      const done = inspect
        ? message(
            [
              {
                type: "toolCall",
                id: `read-${turn}`,
                name: "read",
                arguments: { path: "source.ts" },
              },
            ],
            "toolUse",
          )
        : submission(`submit-${turn}`, "Finished inspection");
      queueMicrotask(() => stream.push({ type: "done", reason: "toolUse", message: done }));
      return stream;
    });
    const result = await runReviewer(
      {
        cwd: root,
        snapshot: snapshot(root),
        task: { id: "state", mode: "state", instructions: "Inspect the source." },
        packetHash: "c".repeat(64),
        prompt: "Inspect the source.",
        model: reviewerModel,
        providerAuthority,
        secondOpinion: timeoutMs ? { timeoutMs } : undefined,
        ...(resume && { context, resume: { context, packetEntryId, followUp: false } }),
      },
      { onReminderDelivered },
    );
    expect(result.kind).toBe("success");
    expect(onReminderDelivered).toHaveBeenCalledTimes(nudges);
    if (nudges) expect(onReminderDelivered).toHaveBeenCalledWith(8000);
    // A resumed inspection has the original packet and a new resume instruction.
    const before = resume ? 2 : 1;
    expect(userMessagesPerRequest).toEqual(
      [before, before, before + nudges, before + nudges].slice(0, submitAt),
    );
  } finally {
    vi.useRealTimers();
  }
});

it("restores a captured reviewer context before the optional retrospective", async () => {
  const root = await repository();
  registry.openSession();
  configureDebugRegistry({ enabled: true, agentRunRetrospectivesEnabled: true });
  detach = subscribeDebugPersistence(vi.fn());
  const requestTexts: string[] = [];
  let releaseRetrospective: (() => void) | undefined;
  let releaseSuccessor: (() => void) | undefined;
  let requests = 0;
  const providerAuthority = providerFor((_model, context) => {
    requests++;
    requestTexts.push(JSON.stringify(context.messages));
    const stream = createAssistantMessageEventStream();
    if (requests === 1) {
      const done = submission("first-submit", "FIRST REVIEW");
      queueMicrotask(() => stream.push({ type: "done", reason: "toolUse", message: done }));
    } else if (requests === 2) {
      releaseRetrospective = () =>
        queueMicrotask(() =>
          stream.push({
            type: "done",
            reason: "stop",
            message: message(
              [{ type: "text", text: "DISTINCTIVE RETROSPECTIVE ANSWER" }],
              "stop",
              retrospectiveUsage,
            ),
          }),
        );
    } else if (requests === 3) {
      const done = message(
        [
          {
            type: "toolCall",
            id: "second-read",
            name: "read",
            arguments: { path: "source.ts" },
          },
        ],
        "toolUse",
      );
      queueMicrotask(() => stream.push({ type: "done", reason: "toolUse", message: done }));
    } else if (requests === 4) {
      releaseSuccessor = () => {
        const done = submission("second-submit", "SECOND REVIEW");
        queueMicrotask(() => stream.push({ type: "done", reason: "toolUse", message: done }));
      };
    } else {
      queueMicrotask(() =>
        stream.push({
          type: "done",
          reason: "stop",
          message: message([{ type: "text", text: "Unexpected request." }], "stop"),
        }),
      );
    }
    return stream;
  });
  const invocation = {
    cwd: root,
    snapshot: snapshot(root),
    task: { id: "state", mode: "state" as const, instructions: "Inspect the source." },
    packetHash: "c".repeat(64),
    model: reviewerModel,
    providerAuthority,
    captureContext: true,
  };

  const first = await runReviewer({
    ...invocation,
    prompt: "FIRST PACKET\nInspect the source.",
    registry,
  });
  expect(first.kind).toBe("success");
  if (!first.context) throw new Error("Expected captured reviewer context.");
  expect(JSON.stringify(first.context)).toContain("FIRST PACKET");
  expect(JSON.stringify(first.context)).not.toContain("Reflect briefly");
  await vi.waitFor(() => expect(releaseRetrospective).toBeDefined());
  expect(registry.hasActive()).toBe(true);

  const successorPromise = runReviewer({
    ...invocation,
    prompt: "SECOND PACKET\nInspect the source.",
    packetHash: "d".repeat(64),
    context: first.context,
  });
  await vi.waitFor(() => expect(releaseSuccessor).toBeDefined());
  expect(requestTexts[2]).toContain("FIRST PACKET");
  expect(requestTexts[2]).not.toContain("Reflect briefly");
  expect(requestTexts[2]).not.toContain("DISTINCTIVE RETROSPECTIVE ANSWER");

  releaseRetrospective?.();
  await vi.waitFor(() => expect(registry.hasActive()).toBe(false));
  expect(JSON.stringify(first.context)).not.toContain("DISTINCTIVE RETROSPECTIVE ANSWER");
  expect(first.usage?.totalTokens).toBe(15);

  releaseSuccessor?.();
  const second = await successorPromise;
  expect(second.kind).toBe("success");
  if (!second.context) throw new Error("Expected captured successor context.");
  expect(JSON.stringify(second.context)).toContain("FIRST PACKET");
  expect(JSON.stringify(second.context)).toContain("SECOND PACKET");
  expect(JSON.stringify(second.context)).not.toContain("Reflect briefly");
  expect(JSON.stringify(second.context)).not.toContain("DISTINCTIVE RETROSPECTIVE ANSWER");
  expect(second.usage?.totalTokens).toBe(30);
  expect(
    getDebugEvents({ category: "agent-run-retrospective", source: "supi-review" }).events[0]?.data,
  ).toMatchObject({
    status: "completed",
    text: "DISTINCTIVE RETROSPECTIVE ANSWER",
    usage: { total: 99 },
  });
}, 20_000);

it("requires current target evidence after restoring prior inspection", async () => {
  const root = await repository();
  let requests = 0;
  const requestTexts: string[] = [];
  const providerAuthority = providerFor((_model, context) => {
    requests++;
    requestTexts.push(JSON.stringify(context.messages));
    const stream = createAssistantMessageEventStream();
    if (requests === 1) {
      const done = message(
        [
          {
            type: "toolCall",
            id: "read-source",
            name: "read",
            arguments: { path: "source.ts" },
          },
        ],
        "toolUse",
      );
      queueMicrotask(() => stream.push({ type: "done", reason: "toolUse", message: done }));
    } else if (requests === 2) {
      const done = submission("first-submit", "FIRST REVIEW");
      queueMicrotask(() => stream.push({ type: "done", reason: "toolUse", message: done }));
    } else {
      queueMicrotask(() =>
        stream.push({
          type: "done",
          reason: "stop",
          message: message([{ type: "text", text: "No submission." }], "stop"),
        }),
      );
    }
    return stream;
  });
  const invocation = {
    cwd: root,
    snapshot: snapshot(root),
    task: { id: "state", mode: "state" as const, instructions: "Inspect the source." },
    packetHash: "c".repeat(64),
    model: reviewerModel,
    providerAuthority,
    captureContext: true,
  };

  const first = await runReviewer({ ...invocation, prompt: "FIRST PACKET\nInspect the source." });
  expect(first.kind).toBe("success");
  if (!first.context) throw new Error("Expected captured reviewer context.");
  expect(JSON.stringify(first.context)).toContain("export const source = 1;");
  expect(requests).toBe(2);

  const second = await runReviewer({
    ...invocation,
    prompt: "SECOND PACKET\nInspect the source.",
    packetHash: "d".repeat(64),
    context: first.context,
  });
  expect(second).toMatchObject({ kind: "failed", failureCode: "missing-structured-output" });
  expect(requests).toBe(3);
  expect(requestTexts[2]).toContain("FIRST PACKET");
  expect(requestTexts[2]).toContain("export const source = 1;");
}, 20_000);
