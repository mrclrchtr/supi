import { chmod, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeSupiConfig } from "@mrclrchtr/supi-core/config";
import { getToolOwner } from "@mrclrchtr/supi-core/context";
import { createPiMock, makeCtx, markSupiProjectTrusted } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ConsultingAgentAdapter,
  ConsultingAgentExecutionOptions,
} from "../../src/agents/types.ts";
import {
  CONSULTING_HANDLE_ENTRY_TYPE,
  ConversationHandleStore,
} from "../../src/conversation/handles.ts";
import { ConsultingRuntime } from "../../src/runtime.ts";
import { registerConsultingRunTool } from "../../src/tool/consulting_run/register.ts";

const roots: string[] = [];
const fakeFacts = {
  answer: {
    answer: "A provider-neutral answer.",
    sources: [],
    workspaceEvidence: [],
  },
  continuation: "opaque-continuation",
  observedActivities: [],
  activityCounts: { web: 0, workspace: 0, other: 0 },
  webUsed: false,
  workspaceUsed: false,
  permissionDenials: 0,
  observedSourceHashes: [],
  observedWorkspacePathHashes: [],
  warnings: [],
};

async function setup(): Promise<{
  cwd: string;
  execute: ReturnType<typeof vi.fn>;
  pi: ReturnType<typeof createPiMock>;
}> {
  const root = await mkdtemp(join(tmpdir(), "supi-consulting-workflow-"));
  roots.push(root);
  vi.stubEnv("PI_CODING_AGENT_DIR", join(root, ".pi", "agent"));
  const cwd = join(root, "repo");
  const consultationWorkspace = join(root, "consultation-workspace");
  await Promise.all([mkdir(cwd), mkdir(consultationWorkspace)]);
  const execute = vi.fn<ConsultingAgentAdapter["execute"]>(
    async (_options: ConsultingAgentExecutionOptions) => fakeFacts,
  );
  const adapter: ConsultingAgentAdapter = {
    identity: "antigravity",
    consultationWorkspace,
    discover: vi.fn(async () => ({
      status: "available" as const,
      agent: "antigravity",
      agentVersion: "fake-agent-4",
      catalogue: Object.freeze(["local-model-v2"]),
    })),
    execute,
  };
  const pi = createPiMock();
  const runtime = new ConsultingRuntime({ pi: pi, adapter });
  const _context = makeCtx({ cwd, sessionManager: { getBranch: () => [] } });
  await runtime.startRefresh(cwd);
  await vi.waitFor(() => expect(pi.tools).toHaveLength(1));
  // scripts/__tests__/tool-registration-metadata.test.mjs cannot discover this tool.
  expect(getToolOwner("consulting_run")).toBe("supi-consulting");
  return { cwd, execute, pi };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("consulting_run with a private test adapter", () => {
  it("requires an agent and model, then binds a follow-up to the original selection", async () => {
    const { cwd, execute, pi } = await setup();
    const context = makeCtx({ cwd, sessionManager: { getBranch: () => [] } });
    const tool = pi.tools[0] as {
      execute: (...args: unknown[]) => Promise<{ details?: unknown }>;
      parameters: unknown;
    };
    const initial = {
      prompt: "begin",
      new: { agent: "antigravity", model: "local-model-v2", workspace: false },
    };

    expect(() => JSON.stringify(tool.parameters)).not.toThrow();
    await expect(
      tool.execute(
        "missing-agent",
        {
          prompt: "begin",
          new: { model: "local-model-v2", workspace: false },
        },
        undefined,
        undefined,
        context,
      ),
    ).rejects.toThrow();
    await expect(
      tool.execute(
        "wrong-agent",
        {
          prompt: "begin",
          new: { agent: "unsupported", model: "local-model-v2", workspace: false },
        },
        undefined,
        undefined,
        context,
      ),
    ).rejects.toThrow();
    await expect(
      tool.execute(
        "wrong-model",
        {
          prompt: "begin",
          new: { agent: "antigravity", model: "gemini-4-hydrogen-low", workspace: false },
        },
        undefined,
        undefined,
        context,
      ),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();

    const first = await tool.execute("first", initial, undefined, undefined, context);
    const handle = (first.details as { handle: string }).handle;
    await expect(
      tool.execute(
        "override",
        {
          prompt: "continue",
          continue: { handle, model: "local-model-v2" },
        },
        undefined,
        undefined,
        context,
      ),
    ).rejects.toThrow();
    expect(execute).toHaveBeenCalledTimes(1);

    await tool.execute(
      "follow-up",
      { prompt: "continue", continue: { handle } },
      undefined,
      undefined,
      context,
    );
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        model: "local-model-v2",
        workspaceAccess: false,
        canonicalWorkingDirectory: await realpath(join(cwd, "..", "consultation-workspace")),
      }),
    );
    expect(execute.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({
        model: "local-model-v2",
        workspaceAccess: false,
        continuation: "opaque-continuation",
      }),
    );
    expect(execute.mock.calls[1]?.[0]).toMatchObject({
      canonicalWorkingDirectory: execute.mock.calls[0]?.[0].canonicalWorkingDirectory,
    });
    expect(pi.entries).toContainEqual({
      type: CONSULTING_HANDLE_ENTRY_TYPE,
      data: expect.objectContaining({ action: "created" }),
    });
  });

  it.each([false, true])("reloads directory grants: %s", async (workspace) => {
    const { cwd, execute, pi } = await setup();
    markSupiProjectTrusted(cwd);
    const root = join(cwd, "..");
    const directory = join(root, "review-artifacts");
    await mkdir(directory);
    const save = (directories: string[]) =>
      writeSupiConfig(
        { section: "consulting", scope: "project", cwd },
        { additionalDirectories: directories },
      );
    save([directory]);
    const context = makeCtx({ cwd });
    const tool = pi.tools[0] as {
      execute: (...args: unknown[]) => Promise<{ details?: unknown }>;
    };
    const first = await tool.execute(
      "first",
      { prompt: "review", new: { agent: "antigravity", model: "local-model-v2", workspace } },
      undefined,
      undefined,
      context,
    );
    expect(execute.mock.calls[0]?.[0]).toMatchObject({
      additionalDirectories: [await realpath(directory)],
    });
    save([]);
    await tool.execute(
      "follow-up",
      { prompt: "continue", continue: { handle: (first.details as { handle: string }).handle } },
      undefined,
      undefined,
      context,
    );
    expect(execute.mock.calls[1]?.[0]).toMatchObject({ additionalDirectories: [] });
    save([join(root, "missing")]);
    await expect(
      tool.execute(
        "invalid-directory",
        { prompt: "review", new: { agent: "antigravity", model: "local-model-v2", workspace } },
        undefined,
        undefined,
        context,
      ),
    ).rejects.toThrow(/directory/i);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it.skipIf(process.getuid?.() === 0).each([0o100, 0o400])(
    "rejects inaccessible roots: %s",
    async (mode) => {
      const { cwd, execute, pi } = await setup();
      markSupiProjectTrusted(cwd);
      const directory = join(cwd, "..", "restricted");
      await mkdir(directory);
      const tool = pi.tools[0] as {
        execute: (...args: unknown[]) => Promise<{ details?: unknown }>;
      };
      const context = makeCtx({ cwd });
      const first = await tool.execute(
        "first",
        {
          prompt: "begin",
          new: { agent: "antigravity", model: "local-model-v2", workspace: false },
        },
        undefined,
        undefined,
        context,
      );
      const followUp = {
        prompt: "continue",
        continue: { handle: (first.details as { handle: string }).handle },
      };
      writeSupiConfig(
        { section: "consulting", scope: "project", cwd },
        { additionalDirectories: [directory] },
      );
      await chmod(directory, mode);
      try {
        await expect(
          tool.execute("denied", followUp, undefined, undefined, context),
        ).rejects.toThrow(/directory/i);
        expect(execute).toHaveBeenCalledTimes(1);
      } finally {
        await chmod(directory, 0o700);
      }
      await tool.execute("retry", followUp, undefined, undefined, context);
      expect(execute).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ["Pi declines trust", false],
    ["Pi trusts the project only by default", true],
  ])("ignores project directory grants when %s", async (_case, piTrusted) => {
    const { cwd, execute, pi } = await setup();
    const root = join(cwd, "..");
    const directory = join(root, "global-artifacts");
    await mkdir(directory);
    writeSupiConfig(
      { section: "consulting", scope: "global", cwd },
      { additionalDirectories: [directory] },
    );
    writeSupiConfig(
      { section: "consulting", scope: "project", cwd },
      { additionalDirectories: ["/untrusted-external-root"] },
    );
    const tool = pi.tools[0] as { execute: (...args: unknown[]) => Promise<unknown> };
    await tool.execute(
      "untrusted",
      {
        prompt: "review",
        new: { agent: "antigravity", model: "local-model-v2", workspace: false },
      },
      undefined,
      undefined,
      makeCtx({ cwd, isProjectTrusted: () => piTrusted }),
    );
    expect(execute.mock.calls[0]?.[0]).toMatchObject({
      additionalDirectories: [await realpath(directory)],
    });
  });

  it("rejects unknown and unsupported-agent handles before adapter work", async () => {
    const execute = vi.fn<ConsultingAgentAdapter["execute"]>(async () => fakeFacts);
    const adapter: ConsultingAgentAdapter = {
      identity: "antigravity",
      consultationWorkspace: "/consultation-workspace",
      discover: async () => ({
        status: "available",
        agent: "antigravity",
        agentVersion: "agent-v1",
        catalogue: ["local-model-v2"],
      }),
      execute,
    };
    const handles = new ConversationHandleStore();
    handles.rebuild([
      {
        type: "custom",
        customType: CONSULTING_HANDLE_ENTRY_TYPE,
        data: {
          version: 1,
          action: "created",
          record: {
            handle: "consult_abcdef",
            agent: "other-agent",
            model: "local-model-v2",
            continuation: "opaque-state",
            canonicalWorkingDirectory: "/workspace",
            workspaceAccess: false,
            agentVersion: "agent-v1",
            status: "active",
          },
        },
      },
    ]);
    const pi = createPiMock();
    registerConsultingRunTool({
      pi: pi,
      adapter,
      availability: {
        status: "available",
        agent: "antigravity",
        agentVersion: "agent-v1",
        catalogue: ["local-model-v2"],
      },
      handles,
    });
    const tool = pi.tools[0] as {
      name: string;
      execute: (...args: unknown[]) => Promise<unknown>;
    };
    expect(pi.tools.map((item) => (item as { name: string }).name)).toEqual(["consulting_run"]);
    const context = makeCtx({ cwd: "/workspace" });

    await expect(
      tool.execute(
        "unsupported",
        { prompt: "continue", continue: { handle: "consult_abcdef" } },
        undefined,
        undefined,
        context,
      ),
    ).rejects.toThrow(/unsupported Consulting Agent/);
    await expect(
      tool.execute(
        "unknown",
        { prompt: "continue", continue: { handle: "consult_012345" } },
        undefined,
        undefined,
        context,
      ),
    ).rejects.toThrow(/Unknown Conversation Handle/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps pre-process failures active and retires a canceled started follow-up", async () => {
    const { cwd, execute, pi } = await setup();
    const context = makeCtx({ cwd, sessionManager: { getBranch: () => [] } });
    const tool = pi.tools[0] as {
      execute: (...args: unknown[]) => Promise<{ details?: unknown }>;
    };
    const first = await tool.execute(
      "first",
      { prompt: "begin", new: { agent: "antigravity", model: "local-model-v2", workspace: false } },
      undefined,
      undefined,
      context,
    );
    const handle = (first.details as { handle: string }).handle;
    execute.mockImplementationOnce(async () => {
      throw new Error("pre-process failure");
    });
    await expect(
      tool.execute(
        "pre-process-failure",
        { prompt: "retry", continue: { handle } },
        undefined,
        undefined,
        context,
      ),
    ).rejects.toThrow("pre-process failure");

    execute.mockImplementationOnce(async (options) => {
      options.onProcessStart?.();
      const error = new Error("canceled after start");
      error.name = "AbortError";
      throw error;
    });
    await expect(
      tool.execute(
        "started-cancellation",
        { prompt: "retry", continue: { handle } },
        undefined,
        undefined,
        context,
      ),
    ).resolves.toMatchObject({
      isError: true,
      content: [{ type: "text", text: "canceled after start" }],
      details: { model: "local-model-v2" },
    });
    const callsAfterRetirement = execute.mock.calls.length;
    await expect(
      tool.execute(
        "retired",
        { prompt: "retry again", continue: { handle } },
        undefined,
        undefined,
        context,
      ),
    ).rejects.toThrow(/retired/);
    expect(execute).toHaveBeenCalledTimes(callsAfterRetirement);
  });
});
