import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initTheme, SessionManager, type Skill } from "@earendil-works/pi-coding-agent";
import type {
  AgentRunContext,
  AgentRunOutcome,
  StartRegisteredAgentRunOptions,
} from "@mrclrchtr/supi-agent-runtime/api";
import { AskUserParamsSchema } from "@mrclrchtr/supi-ask-user/api";
import {
  createSettingsContributionCollector,
  provideChildWebTools,
  SUPI_SETTINGS_COLLECT_EVENT,
  writeSupiConfig,
} from "@mrclrchtr/supi-core/api";
import { createPiMock, makeCtx } from "@mrclrchtr/supi-test-utils";
import { testModelContext } from "@mrclrchtr/supi-test-utils/background";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PLAN_CRITIC_CHECKPOINT_TYPE } from "../../src/plan-critique/checkpoint.ts";
import {
  PLAN_CRITIQUE_COMMAND,
  registerPlanCritiqueCommand,
} from "../../src/plan-critique/command.ts";
import { registerPlanCritiqueSettings } from "../../src/plan-critique/settings.ts";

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

/**
 * A Plan Critic that ends with `text` and returns its native child context: the restored
 * context, if any, extended by one exchange of the run.
 */
function criticWithContext(text: string): ScriptedRun {
  return async (options) => {
    const restored = options.inputs.context;
    const manager = SessionManager.inMemory(cwd, undefined, [...(restored?.entries ?? [])]);
    if (restored?.leafId) manager.branch(restored.leafId);
    manager.appendMessage({ role: "user", content: options.prompt, timestamp: Date.now() });
    manager.appendMessage({ role: "user", content: `(critic) ${text}`, timestamp: Date.now() });
    const context: AgentRunContext = {
      entries: manager.getEntries(),
      leafId: manager.getLeafId(),
    };
    return { kind: "success", value: text, context };
  };
}

/** A branch entry that saves a Plan Critic Checkpoint in the containing session. */
function checkpointEntry(data: unknown) {
  return { type: "custom", customType: PLAN_CRITIC_CHECKPOINT_TYPE, data };
}

function user(content: string) {
  return { type: "message", message: { role: "user", content } };
}

function assistant(
  content: Array<
    | { type: "text"; text: string }
    | { type: "toolCall"; id: string; name?: string; arguments?: unknown }
  >,
  stopReason = "stop",
) {
  return { type: "message", message: { role: "assistant", content, stopReason } };
}

/** A model of the `test` provider; reasoning models support thinking up to `high`. */
function testModel(id: string, reasoning = false) {
  return {
    provider: "test",
    id,
    name: id,
    api: "openai-completions",
    reasoning,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 32_000,
    maxTokens: 4_000,
  };
}

const classifier = { type: "classifier", provider: "test", id: "judge", name: "Judge" };

/** A session registry that offers one classifier to codemode scripts. */
const auxiliaryModels = {
  getAvailableOfType: async (type: string) => (type === "classifier" ? [classifier] : []),
  classify: vi.fn(),
};

const loaders: Array<{ handleInput: (data: string) => void; dispose?: () => void }> = [];
let root: string;
let agentDir: string;
let homeDir: string;
let cwd: string;

beforeAll(() => initTheme("dark"));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plan-critique-"));
  agentDir = join(root, "agent");
  // Global SuPi settings resolve from here, never from the developer's home directory.
  homeDir = join(root, "home");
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
  /** Arguments of the command; none by default. */
  args?: string;
  branch?: unknown[];
  /** Compaction-aware context entries; the branch by default. */
  contextEntries?: unknown[];
  mode?: "tui" | "rpc" | "json" | "print";
  idle?: () => boolean;
  model?: unknown;
  /** Thinking level of the containing session; medium by default. */
  thinkingLevel?: string;
  draft?: string;
  /** Plan Critique settings stored in the project's SuPi configuration. */
  settings?: Record<string, unknown>;
  /** Overrides of the containing session's model registry. */
  modelRegistry?: Record<string, unknown>;
  /** Models the containing session is scoped to; none means every model is allowed. */
  scopedModels?: Array<{ model: unknown }>;
  /** Skills the containing session has loaded. */
  skills?: Skill[];
  /** Set up the containing session's extension API before the command runs. */
  prepare?: (pi: ReturnType<typeof createPiMock>) => void;
}

/** Invoke the captured command handler with a TUI loader that runs its operation. */
async function invoke(setup: Setup = {}) {
  const pi = createPiMock();
  registerPlanCritiqueCommand(pi, homeDir);
  const working: string[] = [];
  pi.events.on("supi:working:start", () => working.push("start"));
  pi.events.on("supi:working:end", () => working.push("end"));
  const sendUserMessage = vi.fn();
  const appendEntry = vi.fn();
  Object.assign(pi, { sendUserMessage, appendEntry });
  setup.prepare?.(pi);
  if (setup.settings) {
    writeSupiConfig({ section: "plan-critique", scope: "project", cwd }, setup.settings, {
      homeDir,
    });
  }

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
    getSystemPromptOptions: () => ({ skills: setup.skills ?? [] }),
    ...(setup.model === undefined ? {} : { model: setup.model }),
    ...(setup.thinkingLevel ? { thinkingLevel: setup.thinkingLevel } : {}),
    ...(setup.scopedModels ? { scopedModels: setup.scopedModels } : {}),
    sessionManager: {
      getBranch: () => setup.branch ?? [assistant([{ type: "text", text: "The plan." }])],
      // Without compaction, the context entries are the branch.
      buildContextEntries: () =>
        setup.contextEntries ?? setup.branch ?? [assistant([{ type: "text", text: "The plan." }])],
    },
    modelRegistry: {
      ...(base.modelRegistry as object),
      getProvider: vi.fn(),
      getProviderAuth: vi.fn(),
      getApiKeyAndHeaders: vi.fn(),
      ...setup.modelRegistry,
    },
    ui: { ...ui, custom },
  };
  const command = pi.commands.get(PLAN_CRITIQUE_COMMAND) as {
    handler: (args: string, ctx: unknown) => Promise<void>;
  };
  await command.handler(setup.args ?? "", ctx);
  return {
    ctx,
    notify: ui.notify,
    sendUserMessage,
    appendEntry,
    setEditorText: ui.setEditorText,
    working,
  };
}

/** A skill the containing session has loaded, backed by a real `SKILL.md` file. */
function loadedSkill(name: string, disableModelInvocation = false): Skill {
  const baseDir = join(root, "skills", name);
  const filePath = join(baseDir, "SKILL.md");
  mkdirSync(baseDir, { recursive: true });
  const hidden = disableModelInvocation ? "disable-model-invocation: true\n" : "";
  writeFileSync(
    filePath,
    `---\nname: ${name}\ndescription: ${name} workflow\n${hidden}---\nBody\n`,
  );
  return {
    name,
    description: `${name} workflow`,
    filePath,
    baseDir,
    sourceInfo: {} as Skill["sourceInfo"],
    disableModelInvocation,
  };
}

/** The Plan Critique settings module as `/supi-settings` collects it. */
function planCritiqueSettingsModule() {
  const pi = createPiMock();
  registerPlanCritiqueSettings(pi, homeDir);
  const collector = createSettingsContributionCollector();
  pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, collector);
  const [module, ...others] = collector.result().modules;
  if (!module || others.length > 0) throw new Error("expected one Plan Critique settings module");
  return module;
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
    // Earlier messages reach it only as the conversation before the plan.
    expect(options?.prompt?.indexOf("An older answer.")).toBeLessThan(
      options?.prompt?.indexOf("<plan>") ?? 0,
    );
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
      "codemode",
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
    expect(loader?.getSystemPrompt()).toContain("Change nothing:");
    expect(loader?.getSystemPrompt()).toContain("what you did not verify");
    expect(loader?.getAgentsFiles().agentsFiles.map((file) => file.content)).toEqual([
      "global rules",
      "project rules",
    ]);
    expect(loader?.getSkills().skills).toEqual([]);
  });

  it("runs the Plan Critic on the configured model", async () => {
    const other = testModel("other");
    await invoke({
      settings: { model: "test/other" },
      modelRegistry: {
        find: (provider: string, id: string) =>
          provider === "test" && id === "other" ? other : undefined,
      },
    });

    expect(run.calls).toHaveLength(1);
    expect(run.calls[0]?.inputs.model).toBe(other);
    expect(run.calls[0]?.registration.metadata.modelId).toBe("test/other");
  });

  it.each([
    { configured: undefined, expected: "low", name: "the session's level without a setting" },
    { configured: "minimal", expected: "minimal", name: "a configured level the model supports" },
    { configured: "max", expected: "high", name: "a configured level clamped to the model" },
  ])("runs the Plan Critic with $name", async ({ configured, expected }) => {
    // The session thinks at low, not at Pi's medium default; its model supports up to high.
    await invoke({
      model: testModel("reasoner", true),
      thinkingLevel: "low",
      settings: configured === undefined ? {} : { thinking: configured },
    });

    expect(run.calls).toHaveLength(1);
    expect(run.calls[0]?.inputs.thinkingLevel).toBe(expected);
    expect(run.calls[0]?.registration.metadata.thinkingLevel).toBe(expected);
  });

  it("authorizes the session's auxiliary models for the Plan Critic's codemode", async () => {
    await invoke({ modelRegistry: auxiliaryModels });

    expect(run.calls).toHaveLength(1);
    expect(run.calls[0]?.inputs.tools).toContain("codemode");
    expect(run.calls[0]?.inputs.authorizedAuxiliaryModels).toEqual({
      classifiers: [classifier],
      images: [],
    });
  });

  it("gives the Plan Critic no codemode and no auxiliary models when its setting is off", async () => {
    await invoke({ settings: { codemode: false }, modelRegistry: auxiliaryModels });

    expect(run.calls).toHaveLength(1);
    expect(run.calls[0]?.inputs.tools).not.toContain("codemode");
    expect(run.calls[0]?.inputs.authorizedAuxiliaryModels).toBeUndefined();
  });

  // Each error names what to correct: the setting and its value, or the configured model.
  it.each<{ name: string; setup: Setup; facts: string[] }>([
    {
      name: "the model setting is no provider/model reference",
      setup: { settings: { model: "gpt5" } },
      facts: ["plan-critique.model", '"gpt5"'],
    },
    {
      name: "the thinking level setting is unknown",
      setup: { settings: { thinking: "ultra" } },
      facts: ["plan-critique.thinking", '"ultra"'],
    },
    {
      name: "the codemode setting is no boolean",
      setup: { settings: { codemode: "yes" } },
      facts: ["plan-critique.codemode", '"yes"'],
    },
    {
      name: "a skill setting is no name list",
      setup: { settings: { skills: "tdd" } },
      facts: ["plan-critique.skills", '"tdd"'],
    },
    {
      name: "a configured skill is not loaded in the session",
      setup: { settings: { skills: ["tdd", "nope", "gone"] } },
      facts: ['"nope", "gone"', "plan-critique.skills"],
    },
    {
      name: "a configured skill hides itself from the model",
      setup: { settings: { skills: ["tdd", "release"] } },
      facts: ['"release"', "disable-model-invocation", "plan-critique.skills"],
    },
    {
      name: "the configured model is unavailable",
      setup: { settings: { model: "test/other" }, modelRegistry: { find: () => undefined } },
      facts: ["unavailable", "test/other"],
    },
    {
      name: "the configured model has no credentials",
      setup: {
        settings: { model: "test/other" },
        modelRegistry: { find: () => testModel("other"), hasConfiguredAuth: () => false },
      },
      facts: ["not authenticated", "test/other"],
    },
    {
      name: "the configured model is outside the session's model scope",
      setup: {
        settings: { model: "test/other" },
        modelRegistry: { find: () => testModel("other") },
        scopedModels: [{ model: testModel("model") }],
      },
      facts: ["outside", "test/other"],
    },
  ])("stops with a specific error before a run when $name", async ({ setup, facts }) => {
    const result = await invoke({
      ...setup,
      skills: [loadedSkill("tdd"), loadedSkill("release", true)],
    });

    expect(run.calls).toHaveLength(0);
    expect(result.notify).toHaveBeenCalledOnce();
    const [message, level] = vi.mocked(result.notify).mock.calls[0] ?? [];
    expect(level).toBe("error");
    for (const fact of facts) expect(message).toContain(fact);
    expect(result.working).toEqual([]);
  });

  it("runs the Plan Critic with the values set in /supi-settings, and with the global value after the project inherits", async () => {
    const module = planCritiqueSettingsModule();
    const set = (scope: "project" | "global", fieldKey: string, value: string) =>
      module.apply({ scope, cwd, fieldKey, action: { kind: "set", value } });
    const other = testModel("other", true);
    // The session thinks at low, not at Pi's medium default, on a reasoning model.
    const session = {
      model: testModel("reasoner", true),
      thinkingLevel: "low",
      modelRegistry: { find: () => other },
    };
    await set("global", "thinking", "high");
    // `current` lets a project choose the session's level over a global level.
    await set("project", "thinking", "current");
    await set("project", "model", "test/other");
    await set("project", "codemode", "off");

    await invoke(session);

    expect(run.calls).toHaveLength(1);
    expect(run.calls[0]?.inputs.model).toBe(other);
    expect(run.calls[0]?.inputs.thinkingLevel).toBe("low");
    expect(run.calls[0]?.inputs.tools).not.toContain("codemode");

    // Inherit removes the project's key, so the global level applies.
    await module.apply({ scope: "project", cwd, fieldKey: "thinking", action: { kind: "unset" } });
    await invoke(session);

    expect(run.calls).toHaveLength(2);
    expect(run.calls[1]?.inputs.thinkingLevel).toBe("high");
  });

  it("offers the Plan Critic exactly the skills named in /supi-settings", async () => {
    const skills = [loadedSkill("tdd"), loadedSkill("design"), loadedSkill("commit")];
    const loadedSkills = async (call: number) => {
      const loader = run.calls[call]?.inputs.resourceLoader;
      await loader?.reload();
      return loader?.getSkills().skills.map((skill) => [skill.name, skill.filePath]);
    };

    await invoke({ skills });
    expect(await loadedSkills(0)).toEqual([]);

    await planCritiqueSettingsModule().apply({
      scope: "project",
      cwd,
      fieldKey: "skills",
      action: { kind: "set", value: "design, tdd" },
    });
    await invoke({ skills });

    expect(run.calls).toHaveLength(2);
    expect(await loadedSkills(1)).toEqual([
      ["design", skills[1]?.filePath],
      ["tdd", skills[0]?.filePath],
    ]);
  });

  it("gives the Plan Critic the Web tools the containing session provides", async () => {
    const requests: string[] = [];
    const registered: string[][] = [];
    await invoke({
      prepare: (pi) =>
        provideChildWebTools(pi.events, ({ configCwd }) => {
          requests.push(configCwd);
          return {
            toolNames: ["web_fetch_md", "web_search"],
            createFactory: (names) => {
              registered.push([...names]);
              return () => undefined;
            },
          };
        }),
    });

    expect(run.calls).toHaveLength(1);
    const tools = run.calls[0]?.inputs.tools ?? [];
    expect(tools.filter((name) => name.startsWith("web_"))).toEqual(["web_fetch_md", "web_search"]);
    expect(registered).toEqual([["web_fetch_md", "web_search"]]);
    // One capture per Plan Critique, with Web settings bound to the session's directory.
    expect(requests).toEqual([cwd]);
  });

  it("gives the Plan Critic the parent's ask_user schema and tells it the user can answer", async () => {
    await invoke();

    const inputs = run.calls[0]?.inputs;
    const tool = inputs?.customTools?.find((candidate) => candidate.name === "ask_user");
    expect(tool?.parameters).toBe(AskUserParamsSchema);
    expect(tool?.exposure).toBe("model-only");
    await inputs?.resourceLoader?.reload();
    const prompt = inputs?.resourceLoader?.getSystemPrompt() ?? "";
    expect(prompt).toContain("can answer through `ask_user`");
    expect(prompt).toContain("each question the user left undecided");
  });

  it.each([
    {
      name: "answers",
      outcome: { responses: [answered] },
    },
    {
      name: "partial answers as undecided",
      outcome: {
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

  it("passes the questions of the Plan Author's canceled form as open questions", async () => {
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
    const openQuestions = prompt.slice(prompt.indexOf("<open_questions>"));
    expect(openQuestions).toContain("Keep the migration in this change?");
    expect(openQuestions).toContain("- Split (recommended)");
    expect(openQuestions).toContain("Anything else?");
  });

  it("gives a new Plan Critic the conversation before the plan without tool output", async () => {
    await invoke({
      branch: [
        user("Fix issue #5."),
        assistant(
          [
            { type: "thinking", thinking: "Hidden reasoning." } as never,
            { type: "text", text: "Variant A or B?" },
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
            content: [{ type: "text", text: "Scope: Split" }],
          },
        },
        assistant([{ type: "toolCall", id: "b-1", name: "bash", arguments: {} }], "toolUse"),
        {
          type: "message",
          message: {
            role: "toolResult",
            toolCallId: "b-1",
            toolName: "bash",
            content: [{ type: "text", text: "Raw bash output." }],
          },
        },
        user("<plan_critique>An earlier critique.</plan_critique>"),
        user("B"),
        assistant([{ type: "text", text: "The plan." }]),
      ],
    });

    const prompt = run.calls[0]?.prompt ?? "";
    const conversation = prompt.slice(0, prompt.indexOf("Check the following plan."));
    expect(conversation).toContain("The conversation that led to the plan follows.");
    for (const expected of [
      "<user>\nFix issue #5.\n</user>",
      "<plan_author>\nVariant A or B?\n</plan_author>",
      "Keep the migration in this change?",
      "<user_form_answers>\nScope: Split\n</user_form_answers>",
      "An earlier critique.",
      "<user>\nB\n</user>",
    ]) {
      expect(conversation).toContain(expected);
    }
    expect(prompt).not.toContain("Hidden reasoning.");
    expect(prompt).not.toContain("Raw bash output.");
    expect(prompt.match(/The plan\./g)).toHaveLength(1);
  });

  it("gives the Plan Critic Pi's summary instead of compacted messages", async () => {
    const plan = assistant([{ type: "text", text: "The plan." }]);
    await invoke({
      branch: [user("Compacted request."), user("Kept request."), plan],
      contextEntries: [
        { type: "compaction", summary: "The user wants issue #5 fixed." },
        user("Kept request."),
        plan,
      ],
    });

    const prompt = run.calls[0]?.prompt ?? "";
    expect(prompt).toContain("The user wants issue #5 fixed.");
    expect(prompt).toContain("<user>\nKept request.\n</user>");
    expect(prompt).not.toContain("Compacted request.");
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

  it("cancels with Escape while the lookup of auxiliary models is still pending", async () => {
    const result = await invoke({
      modelRegistry: {
        // Pi cannot cancel this lookup; a stalled provider must not block Escape.
        getAvailableOfType: () =>
          new Promise(() => {
            queueMicrotask(() => loaders.at(-1)?.handleInput("\x1b"));
          }),
        classify: vi.fn(),
      },
    });

    expect(run.calls).toHaveLength(0);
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

describe("/supi-plan-critique continuing the earlier Plan Critic", () => {
  /** Run a first Plan Critique and return the checkpoint it saved. */
  async function firstCritique(): Promise<Record<string, unknown>> {
    run.script = criticWithContext("First critique.");
    const first = await invoke({ branch: [assistant([{ type: "text", text: "Plan v1." }])] });
    const saved = first.appendEntry.mock.calls[0];
    expect(saved?.[0]).toBe(PLAN_CRITIC_CHECKPOINT_TYPE);
    return saved?.[1] as Record<string, unknown>;
  }

  it("saves the Plan Critic directly before it sends the critique", async () => {
    run.script = criticWithContext("Plan holds.");

    const result = await invoke();

    expect(run.calls[0]?.captureContext).toBe(true);
    expect(run.calls[0]?.inputs.context).toBeUndefined();
    expect(result.appendEntry).toHaveBeenCalledOnce();
    const [type, checkpoint] = result.appendEntry.mock.calls[0] ?? [];
    expect(type).toBe(PLAN_CRITIC_CHECKPOINT_TYPE);
    expect(checkpoint).toMatchObject({ version: 1, parentCheckpointId: null });
    expect((checkpoint as { entries: unknown[] }).entries).toHaveLength(2);
    expect(result.appendEntry.mock.invocationCallOrder[0]).toBeLessThan(
      result.sendUserMessage.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("continues the latest Plan Critic on the active branch with only the revised plan", async () => {
    const first = await firstCritique();
    run.script = criticWithContext("Second critique.");
    const second = await invoke({
      branch: [
        assistant([{ type: "text", text: "Plan v1." }]),
        checkpointEntry(first),
        user("<plan_critique>First critique.</plan_critique>"),
        assistant([{ type: "text", text: "Plan v2." }]),
        user("Also drop the cache."),
        assistant([{ type: "text", text: "Plan v3." }]),
      ],
    });

    const options = run.calls[1];
    const prompt = options?.prompt ?? "";
    // Only the messages since its last check reach it, without its own critique.
    const conversation = prompt.slice(0, prompt.indexOf("Check the revised plan."));
    expect(conversation).toContain("The conversation since your last check follows.");
    expect(conversation).toContain("<plan_author>\nPlan v2.\n</plan_author>");
    expect(conversation).toContain("<user>\nAlso drop the cache.\n</user>");
    expect(conversation).not.toContain("Plan v1.");
    expect(conversation).not.toContain("First critique.");
    expect(prompt).toMatch(/Check the revised plan\.\n\n<plan>\nPlan v3\.\n<\/plan>$/);
    expect(options?.inputs.context?.entries.map((entry) => entry.id)).toEqual(
      (first.entries as Array<{ id: string }>).map((entry) => entry.id),
    );
    expect(options?.registration.metadata.taskDescription).toContain("revised plan");
    const [, saved] = second.appendEntry.mock.calls[0] ?? [];
    expect(saved).toMatchObject({ parentCheckpointId: first.checkpointId });
    // The new checkpoint holds only the second run's entries, not the restored history.
    expect((saved as { entries: unknown[] }).entries).toHaveLength(2);

    // A third Plan Critique restores the whole chain.
    run.script = criticWithContext("Third critique.");
    await invoke({
      branch: [
        checkpointEntry(first),
        checkpointEntry(saved),
        assistant([{ type: "text", text: "Plan v4." }]),
      ],
    });
    expect(run.calls[2]?.inputs.context?.entries).toHaveLength(4);
    expect(run.calls[2]?.inputs.context?.leafId).toBe((saved as { leafId: string }).leafId);
  });

  it("starts a new Plan Critic with fresh and begins a new chain", async () => {
    const first = await firstCritique();
    run.script = criticWithContext("Fresh critique.");

    const result = await invoke({
      args: " fresh ",
      branch: [checkpointEntry(first), assistant([{ type: "text", text: "Plan v2." }])],
    });

    expect(run.calls[1]?.inputs.context).toBeUndefined();
    expect(run.calls[1]?.prompt).toContain("Check the following plan.");
    expect(result.appendEntry.mock.calls[0]?.[1]).toMatchObject({ parentCheckpointId: null });
  });

  it.each([
    { name: "an unsupported version", data: (first: object) => ({ ...first, version: 2 }) },
    {
      name: "a missing parent checkpoint",
      data: (first: object) => ({ ...first, parentCheckpointId: "elsewhere" }),
    },
    { name: "invalid entries", data: (first: object) => ({ ...first, entries: [{ id: 1 }] }) },
  ])("starts a new Plan Critic with a notice after $name", async ({ data }) => {
    const first = await firstCritique();

    const result = await invoke({
      branch: [checkpointEntry(data(first)), assistant([{ type: "text", text: "Plan v2." }])],
    });

    expect(run.calls[1]?.inputs.context).toBeUndefined();
    expect(result.notify).toHaveBeenCalledWith(expect.stringContaining("unusable"), "warning");
    expect(result.appendEntry.mock.calls[0]?.[1]).toMatchObject({ parentCheckpointId: null });
  });

  it("continues again once a new chain follows an unusable checkpoint", async () => {
    const first = await firstCritique();
    const restarted = await firstCritique();

    const result = await invoke({
      branch: [
        checkpointEntry({ ...first, version: 2 }),
        checkpointEntry(restarted),
        assistant([{ type: "text", text: "Plan v2." }]),
      ],
    });

    expect(run.calls[2]?.inputs.context?.leafId).toBe(restarted.leafId);
    expect(result.notify).not.toHaveBeenCalledWith(expect.stringContaining("unusable"), "warning");
  });

  it.each([
    {
      name: "a failed run",
      script: (async () => ({
        kind: "failed",
        failureCode: "provider-error",
        diagnostics,
      })) as ScriptedRun,
      idle: () => true,
    },
    { name: "a critique that went to the editor", script: undefined, idle: undefined },
  ])("saves no Plan Critic after $name", async ({ script, idle }) => {
    let checks = 0;
    run.script = script ?? criticWithContext("Busy.");

    const result = await invoke({ idle: idle ?? (() => checks++ === 0) });

    expect(result.sendUserMessage).not.toHaveBeenCalled();
    expect(result.appendEntry).not.toHaveBeenCalled();
  });

  it("refuses an unknown argument without starting a run", async () => {
    const result = await invoke({ args: "again" });

    expect(run.calls).toHaveLength(0);
    expect(result.notify).toHaveBeenCalledWith(
      expect.stringContaining('Unknown argument "again"'),
      "warning",
    );
  });

  it("completes the fresh argument", () => {
    const pi = createPiMock();
    registerPlanCritiqueCommand(pi, homeDir);
    const command = pi.commands.get(PLAN_CRITIQUE_COMMAND) as {
      getArgumentCompletions: (prefix: string) => Array<{ value: string }> | null;
    };

    expect(command.getArgumentCompletions("fr")?.map((item) => item.value)).toEqual(["fresh"]);
    expect(command.getArgumentCompletions("x")).toBeNull();
  });
});
