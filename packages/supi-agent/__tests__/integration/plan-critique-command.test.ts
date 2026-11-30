import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initTheme } from "@earendil-works/pi-coding-agent";
import type {
  AgentRunOutcome,
  StartRegisteredAgentRunOptions,
} from "@mrclrchtr/supi-agent-runtime/api";
import { AskUserParamsSchema } from "@mrclrchtr/supi-ask-user/api";
import { createPiMock, makeCtx } from "@mrclrchtr/supi-test-utils";
import { testModelContext } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PLAN_CRITIQUE_COMMAND,
  registerPlanCritiqueCommand,
} from "../../src/plan-critique/command.ts";

type ScriptedRun = (
  options: StartRegisteredAgentRunOptions<string>,
) => Promise<AgentRunOutcome<string | undefined>>;

const run = vi.hoisted(() => ({
  calls: [] as StartRegisteredAgentRunOptions<string>[],
  script: undefined as ScriptedRun | undefined,
}));

const form = vi.hoisted(() => ({
  calls: [] as Array<{ questionnaire: unknown; options: { ui: unknown; signal?: AbortSignal } }>,
  result: undefined as unknown,
}));

vi.mock("@mrclrchtr/supi-ask-user/api", async (importOriginal) => {
  const original = await importOriginal<typeof import("@mrclrchtr/supi-ask-user/api")>();
  return {
    ...original,
    openAskUserForm: async (
      questionnaire: unknown,
      options: { ui: unknown; signal?: AbortSignal },
    ) => {
      form.calls.push({ questionnaire, options });
      return form.result;
    },
  };
});

vi.mock("@mrclrchtr/supi-agent-runtime/api", async (importOriginal) => {
  const original = await importOriginal<typeof import("@mrclrchtr/supi-agent-runtime/api")>();
  return {
    ...original,
    startRegisteredAgentRun: (options: StartRegisteredAgentRunOptions<string>) => {
      run.calls.push(options);
      const taskResult = (run.script ?? success("Looks fine."))(options);
      return {
        runKey: options.registration.metadata.runKey ?? "run",
        steeringAvailable: false,
        taskResult,
        result: taskResult,
        subscribe: () => () => undefined,
        steer: async () => "not-running" as const,
        stop: async () => undefined,
      };
    },
  };
});

const diagnostics = { lifecycle: [], omittedLifecycleCount: 0 } as never;

function success(text: string | undefined): ScriptedRun {
  return async () => ({ kind: "success", value: text as string });
}

const questions = {
  questions: [
    {
      type: "choice",
      id: "scope",
      header: "Scope",
      prompt: "Keep the migration in this change?",
      options: [
        { value: "keep", label: "Keep" },
        { value: "split", label: "Split" },
      ],
      recommendation: "split",
    },
    { type: "text", id: "note", header: "Note", prompt: "Anything else?" },
  ],
};

const answered = {
  questionId: "scope",
  answer: {
    kind: "choice",
    answered: true,
    options: [
      { value: "keep", label: "Keep", selected: false },
      { value: "split", label: "Split", selected: true },
    ],
  },
};

/** A Plan Critic that asks once through its ask_user tool and ends with the tool result. */
const askingCritic: ScriptedRun = async (options) => {
  const tool = options.inputs.customTools?.find((candidate) => candidate.name === "ask_user");
  try {
    const result = await tool?.execute("call-1", questions as never, options.signal, undefined, {
      mode: "print",
      hasUI: false,
    } as never);
    const text = result?.content[0];
    return { kind: "success", value: text?.type === "text" ? text.text : undefined };
  } catch (error) {
    if (options.signal?.aborted) return { kind: "canceled", diagnostics };
    throw error;
  }
};

function assistant(
  content: Array<
    | { type: "text"; text: string }
    | { type: "toolCall"; id: string; name?: string; arguments?: unknown }
  >,
  stopReason = "stop",
) {
  return { type: "message", message: { role: "assistant", content, stopReason } };
}

const loaders: Array<{ handleInput: (data: string) => void; dispose?: () => void }> = [];
let root: string;
let agentDir: string;
let cwd: string;

beforeAll(() => initTheme("dark"));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plan-critique-"));
  agentDir = join(root, "agent");
  cwd = join(root, "repo");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(cwd, ".git"), { recursive: true });
  writeFileSync(join(agentDir, "AGENTS.md"), "global rules");
  writeFileSync(join(cwd, "AGENTS.md"), "project rules");
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
  run.calls.length = 0;
  run.script = undefined;
  form.calls.length = 0;
  form.result = undefined;
});

afterEach(() => {
  for (const loader of loaders.splice(0)) loader.dispose?.();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

interface Setup {
  branch?: unknown[];
  mode?: "tui" | "rpc" | "json" | "print";
  idle?: () => boolean;
  model?: unknown;
  draft?: string;
}

/** Invoke the captured command handler with a TUI loader that runs its operation. */
async function invoke(setup: Setup = {}) {
  const pi = createPiMock();
  registerPlanCritiqueCommand(pi as never);
  const working: string[] = [];
  pi.events.on("supi:working:start", () => working.push("start"));
  pi.events.on("supi:working:end", () => working.push("end"));
  const sendUserMessage = vi.fn();
  Object.assign(pi, { sendUserMessage });

  const base = testModelContext() as unknown as Record<string, unknown>;
  const ui = makeCtx().ui;
  ui.getEditorText = vi.fn(() => setup.draft ?? "");
  const custom = vi.fn(
    (
      factory: (tui: unknown, theme: unknown, keys: unknown, done: (v: unknown) => void) => unknown,
    ) =>
      new Promise((resolve) => {
        loaders.push(
          factory({ requestRender: vi.fn() }, ui.theme, {}, resolve) as {
            handleInput: (data: string) => void;
          },
        );
      }),
  );
  const ctx = {
    ...base,
    cwd,
    mode: setup.mode ?? "tui",
    hasUI: setup.mode !== "print" && setup.mode !== "json",
    isIdle: setup.idle ?? (() => true),
    isProjectTrusted: () => true,
    ...(setup.model === undefined ? {} : { model: setup.model }),
    sessionManager: {
      getBranch: () => setup.branch ?? [assistant([{ type: "text", text: "The plan." }])],
    },
    modelRegistry: {
      ...(base.modelRegistry as object),
      getProvider: vi.fn(),
      getProviderAuth: vi.fn(),
      getApiKeyAndHeaders: vi.fn(),
    },
    ui: { ...ui, custom },
  };
  const command = pi.commands.get(PLAN_CRITIQUE_COMMAND) as {
    handler: (args: string, ctx: unknown) => Promise<void>;
  };
  await command.handler("", ctx);
  return { ctx, notify: ui.notify, sendUserMessage, setEditorText: ui.setEditorText, working };
}

describe("/supi-plan-critique", () => {
  it.each([
    {
      name: "outside the TUI",
      setup: { mode: "rpc" as const },
      text: "only in the interactive TUI",
    },
    { name: "while the agent runs", setup: { idle: () => false }, text: "Wait until the agent" },
    {
      name: "when the last answer has no text",
      setup: { branch: [assistant([{ type: "toolCall", id: "1" }])] },
      text: "has no text",
    },
    { name: "without an answer", setup: { branch: [] }, text: "no agent answer" },
    {
      name: "when the last answer is incomplete",
      setup: { branch: [assistant([{ type: "text", text: "Half a pl" }], "aborted")] },
      text: "incomplete",
    },
  ])("refuses $name without starting a run", async ({ setup, text }) => {
    const result = await invoke(setup);

    expect(run.calls).toHaveLength(0);
    expect(result.sendUserMessage).not.toHaveBeenCalled();
    expect(result.notify).toHaveBeenCalledWith(expect.stringContaining(text), "warning");
    expect(result.working).toEqual([]);
  });

  it("passes the last answer on the active branch verbatim and runs the fixed policy", async () => {
    const plan = "## Plan\n\n1. Change `a.ts`.\n";
    await invoke({
      branch: [
        assistant([{ type: "text", text: "An older answer." }]),
        { type: "message", message: { role: "user", content: "Plan it." } },
        assistant([
          { type: "text", text: plan },
          { type: "toolCall", id: "1" },
          { type: "text", text: "Open question?" },
        ]),
      ],
    });

    expect(run.calls).toHaveLength(1);
    const options = run.calls[0];
    expect(options?.prompt).toContain(`<plan>\n${plan}Open question?\n</plan>`);
    expect(options?.prompt).not.toContain("An older answer.");
    expect(options?.inputs.cwd).toBe(cwd);
    expect(options?.inputs.tools).toEqual([
      "read",
      "grep",
      "find",
      "ls",
      "bash",
      "code_resolve",
      "code_inspect",
      "code_orientation",
      "code_graph",
      "code_find",
      "code_health",
      "ask_user",
    ]);
    expect(options?.inputs.model).toMatchObject({ provider: "test", id: "model" });
    expect(options?.inputs.thinkingLevel).toBe("off");
    expect(options?.registration.metadata).toMatchObject({
      taskId: "Plan Critique",
      kind: "Plan Critic",
      label: "Plan",
      cwd,
    });

    await options?.inputs.resourceLoader?.reload();
    const loader = options?.inputs.resourceLoader;
    expect(loader?.getSystemPrompt()).toContain("You are a Plan Critic.");
    expect(loader?.getSystemPrompt()).toContain("Change nothing.");
    expect(loader?.getSystemPrompt()).toContain("what you did not verify");
    expect(loader?.getAgentsFiles().agentsFiles.map((file) => file.content)).toEqual([
      "global rules",
      "project rules",
    ]);
    expect(loader?.getSkills().skills).toEqual([]);
  });

  it("gives the Plan Critic the parent's ask_user schema and the rules for asking", async () => {
    await invoke();

    const inputs = run.calls[0]?.inputs;
    const tool = inputs?.customTools?.find((candidate) => candidate.name === "ask_user");
    expect(tool?.parameters).toBe(AskUserParamsSchema);
    expect(tool?.exposure).toBe("model-only");
    await inputs?.resourceLoader?.reload();
    const prompt = inputs?.resourceLoader?.getSystemPrompt() ?? "";
    expect(prompt).toContain("Do not ask about plain factual corrections");
    expect(prompt).toContain("Name each question the user left undecided.");
  });

  it.each([
    {
      name: "answers",
      outcome: { outcome: "submitted", responses: [answered] },
    },
    {
      name: "partial answers as undecided",
      outcome: {
        outcome: "needs_discussion",
        responses: [answered, { questionId: "note", answer: { kind: "text", answered: false } }],
      },
    },
  ])("opens the form in the containing session and returns $name", async ({ outcome }) => {
    form.result = outcome;
    run.script = askingCritic;

    const result = await invoke();

    expect(form.calls).toHaveLength(1);
    expect(form.calls[0]?.options.ui).toBe(result.ctx.ui);
    expect(form.calls[0]?.questionnaire).toMatchObject({
      questions: [{ id: "scope" }, { id: "note" }],
    });
    // The scripted critic closes with the tool result, so the frame carries what it received.
    const message = result.sendUserMessage.mock.calls[0]?.[0] as string;
    expect(message).toContain(JSON.stringify(outcome));
  });

  it("rejects an invalid form as a tool error the Plan Critic can correct", async () => {
    run.script = async (options) => {
      const tool = options.inputs.customTools?.find((candidate) => candidate.name === "ask_user");
      await expect(
        tool?.execute("call-1", { questions: [] } as never, options.signal, undefined, {} as never),
      ).rejects.toThrow();
      return { kind: "success", value: "Plan holds." };
    };

    const result = await invoke();

    expect(form.calls).toHaveLength(0);
    expect(result.sendUserMessage).toHaveBeenCalledOnce();
  });

  it("cancels the Plan Critique when the user dismisses the form", async () => {
    form.result = { kind: "cancel" };
    run.script = askingCritic;

    const result = await invoke();

    expect(run.calls[0]?.signal?.aborted).toBe(true);
    expect(result.sendUserMessage).not.toHaveBeenCalled();
    expect(result.setEditorText).not.toHaveBeenCalled();
    expect(result.notify).toHaveBeenCalledWith(expect.stringContaining("dismissed"), "info");
    expect(result.working).toEqual(["start", "end"]);
  });

  it("passes the questions of a canceled ask_user form on as open questions", async () => {
    const plan = "## Plan\n\nI need two decisions.";
    await invoke({
      branch: [
        assistant(
          [
            { type: "text", text: plan },
            { type: "toolCall", id: "ask-1", name: "ask_user", arguments: questions },
          ],
          "toolUse",
        ),
        {
          type: "message",
          message: {
            role: "toolResult",
            toolCallId: "ask-1",
            toolName: "ask_user",
            isError: true,
            content: [{ type: "text", text: "The user interaction was cancelled." }],
          },
        },
        assistant([], "aborted"),
      ],
    });

    expect(run.calls).toHaveLength(1);
    const prompt = run.calls[0]?.prompt ?? "";
    expect(prompt).toContain(`<plan>\n${plan}\n</plan>`);
    expect(prompt).toContain("<open_questions>\n### Scope (`scope`)\nKeep the migration");
    expect(prompt).toContain("- Split (recommended)");
    expect(prompt).toContain("### Note (`note`)\nAnything else?\nFree-text answer.");
  });

  it("refuses an aborted, empty answer that no canceled form explains", async () => {
    const result = await invoke({
      branch: [
        assistant([{ type: "toolCall", id: "b-1", name: "bash", arguments: {} }], "toolUse"),
        {
          type: "message",
          message: { role: "toolResult", toolCallId: "b-1", toolName: "bash", isError: true },
        },
        assistant([], "aborted"),
      ],
    });

    expect(run.calls).toHaveLength(0);
    expect(result.notify).toHaveBeenCalledWith(expect.stringContaining("incomplete"), "warning");
  });

  it("labels the run in /agents with a short excerpt of the plan", async () => {
    const long = "x".repeat(80);
    await invoke({
      branch: [assistant([{ type: "text", text: `\n\n- **Rename** the  loader\n${long}` }])],
    });
    await invoke({ branch: [assistant([{ type: "text", text: `1. ${long}` }])] });

    expect(run.calls[0]?.registration.metadata.label).toBe("Rename the loader");
    expect(run.calls[1]?.registration.metadata.label).toBe(`${"x".repeat(59)}…`);
  });

  it("sends the closing message inside the fixed frame and pairs the working events", async () => {
    run.script = success("  Finding: `a.ts` does not exist.  ");

    const result = await invoke();

    expect(result.sendUserMessage).toHaveBeenCalledOnce();
    const message = result.sendUserMessage.mock.calls[0]?.[0] as string;
    expect(message).toContain("<plan_critique>\nFinding: `a.ts` does not exist.\n</plan_critique>");
    expect(message).toContain("decision by the user is binding");
    expect(message).toContain("raise each of these questions again");
    expect(message).toContain("does not report as decided by the user: it stays open");
    expect(message).toContain("Verify every other point of the critique yourself");
    expect(message).toContain("revise the plan");
    expect(message).toContain("Implement nothing");
    expect(result.working).toEqual(["start", "end"]);
  });

  it.each([
    {
      name: "failure",
      script: (async () => ({
        kind: "failed",
        failureCode: "provider-error",
        diagnostics,
      })) as ScriptedRun,
      text: "failed (provider-error)",
      level: "error",
    },
    {
      name: "cancellation",
      script: (async () => ({ kind: "canceled", diagnostics })) as ScriptedRun,
      text: "canceled",
      level: "info",
    },
    {
      name: "an empty closing message",
      script: success("  \n"),
      text: "without a closing message",
      level: "error",
    },
    {
      name: "a rejected run",
      script: (async () => {
        throw new Error("runner exploded");
      }) as ScriptedRun,
      text: "runner exploded",
      level: "error",
    },
  ])(
    "sends nothing after $name and still ends the working state",
    async ({ script, text, level }) => {
      run.script = script;

      const result = await invoke();

      expect(result.sendUserMessage).not.toHaveBeenCalled();
      expect(result.setEditorText).not.toHaveBeenCalled();
      expect(result.notify).toHaveBeenCalledWith(expect.stringContaining(text), level);
      expect(result.working).toEqual(["start", "end"]);
    },
  );

  it("cancels the run with Escape on the loader", async () => {
    run.script = (options) =>
      new Promise((resolve) => {
        options.signal?.addEventListener("abort", () => resolve({ kind: "canceled", diagnostics }));
        queueMicrotask(() => loaders.at(-1)?.handleInput("\x1b"));
      });

    const result = await invoke();

    expect(run.calls[0]?.signal?.aborted).toBe(true);
    expect(result.sendUserMessage).not.toHaveBeenCalled();
    expect(result.notify).toHaveBeenCalledWith(expect.stringContaining("canceled"), "info");
    expect(result.working).toEqual(["start", "end"]);
  });

  it("puts the framed critique into the editor when the agent became busy", async () => {
    let checks = 0;
    const result = await invoke({ idle: () => checks++ === 0 });

    expect(result.sendUserMessage).not.toHaveBeenCalled();
    expect(result.setEditorText).toHaveBeenCalledWith(expect.stringContaining("<plan_critique>"));
    expect(result.notify).toHaveBeenCalledWith(expect.stringContaining("became busy"), "warning");
    expect(result.working).toEqual(["start", "end"]);
  });

  it("keeps a draft the user typed when the critique goes to the editor", async () => {
    let checks = 0;
    const result = await invoke({ idle: () => checks++ === 0, draft: "my draft" });

    expect(result.setEditorText).toHaveBeenCalledWith(
      expect.stringMatching(/^my draft\n\nAn independent Plan Critic/),
    );
    expect(result.notify).toHaveBeenCalledWith(
      expect.stringContaining("after your draft"),
      "warning",
    );
  });

  it("stops before a run when the session has no model", async () => {
    const result = await invoke({ model: null });

    expect(run.calls).toHaveLength(0);
    expect(result.notify).toHaveBeenCalledWith(expect.stringContaining("no active model"), "error");
    expect(result.working).toEqual([]);
  });
});
