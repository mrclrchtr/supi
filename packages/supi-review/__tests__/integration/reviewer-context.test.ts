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
import { stream as codex } from "@earendil-works/pi-ai/api/openai-codex-responses";
import { stream as completions } from "@earendil-works/pi-ai/api/openai-completions";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { AgentRunRegistry } from "@mrclrchtr/supi-agent-runtime/api";
import {
  configureDebugRegistry,
  getDebugEvents,
  subscribeDebugPersistence,
} from "@mrclrchtr/supi-core/debug";
import { afterEach, expect, it, vi } from "vitest";
import { runReviewer } from "../../src/tool/review_run/runner.ts";
import { prepareVerification } from "../../src/tool/review_run/verification-protocol.ts";
import type { ReviewModelSelection, ReviewSnapshot } from "../../src/types.ts";
import { finding } from "../helpers/review-fixtures.ts";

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
        timeoutMs,
        ...(resume && { context, resume: { context, packetEntryId, followUp: false } }),
      },
      { onReminderDelivered },
    );
    expect(result.kind).toBe("success");
    expect(onReminderDelivered).toHaveBeenCalledTimes(nudges);
    if (nudges) expect(onReminderDelivered).toHaveBeenCalledWith(8000);
    // A resumed inspection has the original packet and a new resume instruction.
    // Pi also projects the round instructions as a user message.
    const before = resume ? 3 : 2;
    expect(userMessagesPerRequest).toEqual(
      [before, before, before + nudges, before + nudges].slice(0, submitAt),
    );
  } finally {
    vi.useRealTimers();
  }
});

function pendingSubmission(signal: AbortSignal | undefined, trailingText: boolean) {
  const stream = createAssistantMessageEventStream();
  const partial = submission("bad", "discard this submission");
  stream.push({ type: "start", partial });
  stream.push({ type: "toolcall_start", contentIndex: 0, partial });
  if (trailingText) {
    partial.content.push({ type: "text", text: "Done." });
    stream.push({ type: "text_start", contentIndex: 1, partial });
    stream.push({ type: "text_delta", contentIndex: 1, delta: "Done.", partial });
  }
  signal?.addEventListener(
    "abort",
    () => {
      stream.push({
        type: "error",
        reason: "aborted",
        error: { ...partial, stopReason: "aborted" },
      });
    },
    { once: true },
  );
  return stream;
}

it.each(["recover", "loop again", "cancel", "timeout"])(
  "interrupts trailing submission text and bounds recovery: %s",
  async (scenario) => {
    const controller = new AbortController();
    const root = await repository();
    if (scenario === "timeout")
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    let requests = 0;
    function interrupt(turn: number, signal?: AbortSignal) {
      if (scenario === "timeout" && turn === 2) vi.advanceTimersByTime(3500);
      const deadline = scenario === "timeout" && turn === 3;
      const pending = pendingSubmission(signal, scenario !== "cancel" && !deadline);
      if (scenario === "cancel") queueMicrotask(() => controller.abort());
      if (deadline) vi.advanceTimersByTime(1500);
      return pending;
    }
    let recoveryPayload = "";
    const providerAuthority = providerFor((_model, context, options) => {
      const turn = ++requests;
      const stream = createAssistantMessageEventStream();
      if (turn === 1) {
        const read = message(
          [{ type: "toolCall", id: "read", name: "read", arguments: { path: "source.ts" } }],
          "toolUse",
        );
        stream.push({ type: "done", reason: "toolUse", message: read });
      } else if (turn === 2 || (turn === 3 && scenario !== "recover")) {
        return interrupt(turn, options?.signal);
      } else {
        completions(model, context, {
          apiKey: "offline",
          onPayload(payload) {
            recoveryPayload = JSON.stringify(payload);
            throw new Error("Offline");
          },
          fetch: async () => {
            throw new Error("Offline");
          },
        });
        stream.push({ type: "done", reason: "toolUse", message: submission("ok", "Recovered") });
      }
      return stream;
    });
    const result = await runReviewer({
      cwd: root,
      snapshot: snapshot(root),
      model: reviewerModel,
      providerAuthority,
      task: { id: "state", mode: "state", instructions: "Inspect the source." },
      packetHash: "c".repeat(64),
      prompt: "Inspect the source.",
      timeoutMs: 5000,
      signal: controller.signal,
      captureContext: true,
      projectTrusted: true,
      submissionRecoveryEnabled: false,
    }).finally(() => vi.useRealTimers());
    if (scenario === "timeout") {
      expect(result).toMatchObject({
        kind: "timeout",
        timeoutMs: 5000,
        submissionRecovery: { status: "interrupted", guardTrigger: "text_after_submission" },
      });
      expect(requests).toBe(3);
      return;
    }
    if (scenario === "cancel") {
      expect(result.kind).toBe("canceled");
      expect(requests).toBe(2);
      return;
    }
    if (scenario === "loop again") {
      expect(requests).toBe(3);
      expect(result).toMatchObject({
        kind: "failed",
        interruption: expect.any(Object),
        submissionRecovery: {
          status: "exhausted",
          attempts: [{ modelId: reviewerModel.canonicalId }],
        },
      });
      return;
    }
    expect(result).toMatchObject({
      kind: "success",
      value: { summary: "Recovered" },
      submissionRecovery: { status: "succeeded" },
    });
    expect(requests).toBe(3);
    expect(recoveryPayload).toContain("export const source");
    expect(recoveryPayload).not.toContain("discard this submission");
  },
);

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

it.each(["continue", "verify", "continue twice"])(
  "preserves the provider prefix but requires new evidence for %s",
  async (mode) => {
    const root = await repository();
    let requests = 0;
    const requestTexts: string[] = [];
    const payloads: { tools: unknown; messages: unknown[] }[] = [];
    const codexBodies: { tools: unknown; input: unknown[]; prompt_cache_key: string }[] = [];
    const providerAuthority = providerFor((_model, context, options) => {
      const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "offline" } };
      codex(
        { ...model, api: "openai-codex-responses", provider: "openai-codex", compat: undefined },
        context,
        {
          apiKey: `offline.${btoa(JSON.stringify(claims))}.offline`,
          sessionId: options?.sessionId,
          transport: "sse",
          fetch: async () => {
            throw new Error("Unexpected network request");
          },
          onPayload(payload) {
            codexBodies.push(payload as (typeof codexBodies)[number]);
            throw new Error("Stop before transport");
          },
        },
      );
      completions(model, context, {
        apiKey: "offline",
        fetch: async () => {
          throw new Error("Unexpected network request");
        },
        onPayload(payload) {
          payloads.push(payload as (typeof payloads)[number]);
          throw new Error("Stop before transport");
        },
      });
      requests++;
      requestTexts.push(JSON.stringify(context.messages));
      const stream = createAssistantMessageEventStream();
      if (requests === 1 || (requests === 3 && mode === "continue twice")) {
        const done = message(
          [
            {
              type: "toolCall",
              id: `read-source-${requests}`,
              name: "read",
              arguments: { path: "source.ts" },
            },
          ],
          "toolUse",
        );
        queueMicrotask(() => stream.push({ type: "done", reason: "toolUse", message: done }));
      } else if (requests === 2 || (requests === 4 && mode === "continue twice")) {
        const done = submission(`submit-${requests}`, `Review ${requests / 2}`);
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
      snapshot: {
        ...snapshot(root),
        changes: [{ status: "M" as const, path: "source.ts", additions: 1, deletions: 1 }],
        target: { ...snapshot(root).target, fromCommit: "f".repeat(40) },
      },
      task: { id: "spec", mode: "change" as const, instructions: "Inspect the source." },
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

    let context = first.context;
    if (mode === "continue twice") {
      const middleRoot = await mkdtemp(join(root, "middle-"));
      await writeFile(join(middleRoot, "source.ts"), "export const source = 2;\n");
      execFileSync("git", ["add", "source.ts"], { cwd: middleRoot });
      const middle = await runReviewer({
        ...invocation,
        context,
        cwd: middleRoot,
        prompt: "INTERMEDIATE PACKET",
        reconciliation: { targets: [] },
      });
      expect(middle.kind).toBe("success");
      if (!middle.context) throw new Error("Missing intermediate checkpoint");
      context = middle.context;
    }
    const cwd = await mkdtemp(join(root, "next-"));
    const targets = [{ reference: "F1", carried: false, finding: finding("Old issue") }];
    const accepted = [
      {
        reference: "F2",
        disposition: "accepted" as const,
        finding: finding("Known limitation"),
        explanation: "Manual workaround",
        authorization: "Owner approved the workaround.",
      },
    ];
    const verification =
      mode === "verify"
        ? prepareVerification({
            cwd,
            model: reviewerModel,
            context: first.context,
            workspace: { dependencyBootstrapRan: false },
            targets,
            accepted,
            assignment: {
              task: invocation.task,
              scope: {},
              repositoryRoot: root,
              requestedTarget: {},
              resolvedTarget: invocation.snapshot.target,
              criteriaDigest: "a".repeat(64),
            },
            evidence: {
              kind: "ready",
              sameParent: false,
              integration: invocation.snapshot,
              delta: { fromCommit: "b".repeat(40), changes: [] },
              criteriaChanges: [],
            },
          })
        : undefined;
    const second = await runReviewer({
      ...invocation,
      cwd,
      reconciliation: { targets, accepted },
      prompt: verification?.packet.prompt ?? "SECOND PACKET\nInspect the source.",
      packetHash: verification?.packet.packetHash ?? "d".repeat(64),
      verification,
      context,
    });
    expect(second).toMatchObject({ kind: "failed", failureCode: "missing-structured-output" });
    expect(requests).toBe(mode === "continue twice" ? 5 : 3);
    expect(requestTexts.at(-1)).toContain("FIRST PACKET");
    expect(requestTexts.at(-1)).toContain("export const source = 1;");
    expect(codexBodies).toHaveLength(requests);
    const [prior, follow] = codexBodies.slice(-2);
    expect(prior.tools).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "submit_review" })]),
    );
    expect(follow.tools).toEqual(prior.tools);
    expect(follow.input.slice(0, prior.input.length)).toEqual(prior.input);
    expect(follow.prompt_cache_key).toBeTruthy();
    expect(follow.prompt_cache_key).not.toEqual(prior.prompt_cache_key);
    expect(payloads).toHaveLength(requests);
    const [previous, next] = payloads.slice(-2);
    expect(JSON.stringify(next.messages.slice(previous.messages.length))).toContain(cwd);
    expect(previous.tools).toBeDefined();
    expect(next.tools).toEqual(previous.tools);
    expect(next.messages.slice(0, previous.messages.length)).toEqual(previous.messages);
  },
  20_000,
);
