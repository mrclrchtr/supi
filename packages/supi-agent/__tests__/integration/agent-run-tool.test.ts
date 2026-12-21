import type {
  RegisteredAgentRunHandle,
  StartRegisteredAgentRunOptions,
} from "@mrclrchtr/supi-agent-runtime/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import agentExtension from "../../src/extension.ts";
import {
  context,
  type RegisteredAgentRunTool,
  registerAgentRunToolForTest,
  render,
  runDouble,
  type Shutdown,
  shutdownRegisteredTools,
  theme,
} from "../helpers/agent-run-fixtures.ts";

const mocks = vi.hoisted(() => ({
  startRegisteredAgentRun: vi.fn(),
  combineAgentRunUsage: vi.fn(() => undefined),
  createAgentRunProviderAuthority: vi.fn(() => ({
    getProvider: () => undefined,
    getProviderAuth: async () => undefined,
  })),
}));

vi.mock("@mrclrchtr/supi-agent-runtime/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mrclrchtr/supi-agent-runtime/api")>()),
  startRegisteredAgentRun: mocks.startRegisteredAgentRun,
  combineAgentRunUsage: mocks.combineAgentRunUsage,
  createAgentRunProviderAuthority: mocks.createAgentRunProviderAuthority,
}));

function defaultRun(
  options: StartRegisteredAgentRunOptions<string>,
): RegisteredAgentRunHandle<string> {
  return {
    ...runDouble(options, { value: "x".repeat(60_000) }),
    runKey: options.registration.metadata.runKey ?? "test-run",
  };
}

const shutdowns: Shutdown[] = [];

function registeredTool(): Promise<RegisteredAgentRunTool> {
  return registerAgentRunToolForTest(agentExtension, shutdowns);
}

beforeEach(() => {
  mocks.startRegisteredAgentRun.mockReset();
  mocks.startRegisteredAgentRun.mockImplementation(defaultRun);
});

afterEach(async () => {
  await shutdownRegisteredTools(shutdowns);
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("registered agent_run boundary", () => {
  it("bounds task instructions at 16,000 characters in the registered schema", async () => {
    const tool = await registeredTool();
    const schema = tool.parameters as {
      properties: {
        tasks: {
          items: {
            properties: {
              instructions: { maxLength: number };
              new?: unknown;
              continue?: unknown;
            };
          };
        };
      };
    };

    expect(schema.properties.tasks.items.properties.instructions.maxLength).toBe(16_000);
    expect(schema.properties.tasks.items.properties.new).toBeDefined();
    expect(schema.properties.tasks.items.properties.continue).toBeDefined();
  });

  it("inherits only the parent's retry policy in isolated tasks", async () => {
    const retry = { enabled: false, maxRetries: 7, provider: { maxRetries: 1 } };
    const tool = await registerAgentRunToolForTest((pi) => {
      pi.getSettings = () => ({ retry, defaultThinkingLevel: "high" });
      agentExtension(pi);
    }, shutdowns);
    await tool.execute(
      "call-1",
      {
        mode: "foreground",
        tasks: [{ id: "task-1", new: { profile: "explore" }, instructions: "inspect" }],
      },
      undefined,
      undefined,
      context(),
    );

    const run: StartRegisteredAgentRunOptions<string> =
      mocks.startRegisteredAgentRun.mock.calls[0]?.[0];
    const settings = run.inputs.settingsManager.getSettings();
    expect(settings.retry).toEqual(retry);
    expect(settings.defaultThinkingLevel).toBeUndefined();
  });

  it("rejects invalid input before starting a batch", async () => {
    const tool = await registeredTool();
    await expect(
      tool.execute(
        "call-1",
        {
          tasks: [{ id: "task-1", new: { profile: "explore" }, instructions: "x".repeat(16_001) }],
        },
        undefined,
        undefined,
        context(),
      ),
    ).rejects.toThrow("Invalid agent_run input");
    expect(mocks.startRegisteredAgentRun).not.toHaveBeenCalled();
  });

  it("keeps both output lanes within their bounds through the registered tool", async () => {
    const tool = await registeredTool();
    const result = (await tool.execute(
      "call-1",
      {
        mode: "foreground",
        tasks: [{ id: "task-1", new: { profile: "explore" }, instructions: "inspect" }],
      },
      undefined,
      undefined,
      context(),
    )) as {
      details: {
        tasks: Array<{ finalText: string; finalTextFull: string }>;
        transcriptSources?: unknown;
        runKeys?: unknown;
      };
    };

    expect(Buffer.byteLength(result.details.tasks[0]?.finalText ?? "", "utf8")).toBeLessThanOrEqual(
      16_000,
    );
    expect(result.details.tasks[0]?.finalText).toMatch(
      // One 60,000-character line exceeds Pi read's limit, so the notice continues by bytes.
      /Line 1 exceeds the read limit; use bash: tail -c \+\d+ \S+ \| head -c \d+\]$/,
    );
    expect(result.details.tasks[0]?.finalTextFull.length).toBeLessThanOrEqual(51_200);
    expect(result.details.tasks[0]?.finalTextFull).toContain("[truncated:");
    expect(result.details).not.toHaveProperty("transcriptSources");
    expect(result.details).not.toHaveProperty("runKeys");
  });

  it("renders live lifecycle states, progress metrics, and safe recent activity", async () => {
    const tool = await registeredTool();
    const partial = tool.renderResult(
      {
        details: {
          tasks: [
            {
              taskId: "starting-task",
              profileId: "explore",
              status: "starting",
              turns: 0,
              toolUses: 0,
              recentActivity: ["turn:start"],
            },
            {
              taskId: "running-task",
              profileId: "explore",
              status: "running",
              turns: 2,
              toolUses: 3,
              usage: { totalTokens: 1_234 },
              recentActivity: ["read src/app.ts"],
            },
            {
              taskId: "stopping-task",
              profileId: "explore",
              status: "stopping",
              turns: 4,
              toolUses: 5,
              recentActivity: ["tool:end:bash:error"],
            },
          ],
          completedCount: 0,
          totalCount: 3,
        },
      },
      { expanded: false, isPartial: true },
      theme,
      {},
    );
    const text = render(partial);

    expect(text).toContain("starting");
    expect(text).toContain("running");
    expect(text).toContain("stopping");
    expect(text).toContain("2 turns");
    expect(text).toContain("3 tools");
    expect(text).toContain("1.2k tokens");
    expect(text).toContain("read src/app.ts");
  });
});
