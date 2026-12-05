import { existsSync } from "node:fs";
import { join } from "node:path";
import { fixedSupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFns = vi.hoisted(() => ({
  clearDebugEvents: vi.fn(),
  configureDebugRegistry: vi.fn(),
  getDebugEvents: vi.fn(),
  getDebugSummary: vi.fn(),
  isDebugLevel: vi.fn((value) => value === "warning"),
  isDebugOperationId: vi.fn((value) => value === "op-AAAAAAAAAAAAAAAAAAAAAA"),
  matchesDebugEventQuery: vi.fn(() => true),
  loadSupiConfig: vi.fn(),
  defineConfigSettings: vi.fn((options) => options),
  registerSettings: vi.fn(),
  registerContextProvider: vi.fn(),
  redactDebugData: vi.fn((value) => value),
  subscribeDebugEvents: vi.fn(() => vi.fn()),
  subscribeDebugPersistence: vi.fn<(sink: (event: unknown) => void) => () => void>(() => vi.fn()),
  maybeLogLoadStatus: vi.fn(),
  isDebugRegistryEnabled: vi.fn(() => true),
  canPersistDebugEvent: vi.fn(() => true),
  recordDebugEvent: vi.fn(),
  collectRuntimeProvenance: vi.fn(async () => ({ version: "1.2.3", commit: "abc" })),
}));

vi.mock("../../src/provenance.ts", () => ({
  RUNTIME_PROVENANCE_CATEGORY: "runtime-provenance",
  collectRuntimeProvenance: mockFns.collectRuntimeProvenance,
}));

vi.mock("@mrclrchtr/supi-core/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mrclrchtr/supi-core/config")>()),
  loadSupiConfig: mockFns.loadSupiConfig,
}));

vi.mock("@mrclrchtr/supi-core/settings", () => ({
  defineConfigSettings: mockFns.defineConfigSettings,
  registerSettings: mockFns.registerSettings,
}));

vi.mock("@mrclrchtr/supi-core/context", () => ({
  declareToolOwner: vi.fn(),
  registerContextProvider: mockFns.registerContextProvider,
}));

vi.mock("../../src/status-log.ts", () => ({
  maybeLogLoadStatus: mockFns.maybeLogLoadStatus,
}));

vi.mock("@mrclrchtr/supi-core/debug", () => ({
  clearDebugEvents: mockFns.clearDebugEvents,
  configureDebugRegistry: mockFns.configureDebugRegistry,
  DEBUG_EVENT_ENTRY_TYPE: "supi-debug-event",
  DEBUG_REGISTRY_DEFAULTS: {
    enabled: false,
    agentAccess: "sanitized",
    maxEvents: 100,
    agentRunRetrospectivesEnabled: false,
    persistLevel: "info",
  },
  getDebugEvents: mockFns.getDebugEvents,
  getDebugSummary: mockFns.getDebugSummary,
  isDebugRegistryEnabled: mockFns.isDebugRegistryEnabled,
  canPersistDebugEvent: mockFns.canPersistDebugEvent,
  recordDebugEvent: mockFns.recordDebugEvent,
  isDebugLevel: mockFns.isDebugLevel,
  isDebugOperationId: mockFns.isDebugOperationId,
  matchesDebugEventQuery: mockFns.matchesDebugEventQuery,
  redactDebugData: mockFns.redactDebugData,
  subscribeDebugEvents: mockFns.subscribeDebugEvents,
  subscribeDebugPersistence: mockFns.subscribeDebugPersistence,
}));

import { createPiMock } from "@mrclrchtr/supi-test-utils";
import debugExtension from "../../src/debug.ts";

const ENABLED_CONFIG = {
  enabled: true,
  agentAccess: "sanitized",
  maxEvents: 100,
  agentRunRetrospectivesEnabled: false,
} as const;

type MockDebugConfig = {
  enabled: unknown;
  agentAccess: unknown;
  maxEvents: unknown;
  agentRunRetrospectivesEnabled?: unknown;
  persistLevel?: unknown;
};

function setup(config: MockDebugConfig = ENABLED_CONFIG) {
  mockFns.loadSupiConfig.mockReturnValue(config);
  mockFns.configureDebugRegistry.mockImplementation((value) => value);
  mockFns.getDebugEvents.mockReturnValue({ events: [], rawAccessDenied: false });
  mockFns.getDebugSummary.mockReturnValue(null);
  const pi = createPiMock();
  void debugExtension(pi);
  return pi;
}

describe("supi-debug extension setup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("registers debug and cache settings, context provider, commands, tools, and lifecycle handlers", () => {
    const pi = setup();

    expect(mockFns.defineConfigSettings.mock.calls.map(([config]) => config.id)).toEqual([
      "debug",
      "cache",
    ]);
    expect(mockFns.registerSettings).toHaveBeenCalledTimes(2);
    expect(mockFns.registerContextProvider).toHaveBeenCalledOnce();
    expect(pi.handlers.has("session_start")).toBe(true);
    expect(pi.handlers.has("resources_discover")).toBe(true);
    expect([...pi.commands.keys()]).toEqual(
      expect.arrayContaining(["supi-debug", "supi-cache-history", "supi-cache-forensics"]),
    );
    expect(pi.tools.map((tool) => (tool as { name: string }).name)).toEqual([
      "debug",
      "tui_render",
      "cache_forensics",
    ]);
    expect(pi.toolRenderers).toHaveLength(1);
  });

  it("activates tui_render only while its setting is on", () => {
    const pi = setup();
    expect(pi.tools.find((tool) => (tool as { name: string }).name === "tui_render")).toMatchObject(
      { defaultActive: false },
    );
    pi.setActiveTools(["read", "debug"]);

    mockFns.loadSupiConfig.mockReturnValue({ ...ENABLED_CONFIG, tuiRenderTool: true });
    pi.handlers.get("session_start")?.[0]?.({}, { cwd: "/repo", isProjectTrusted: () => true });
    expect(pi.getActiveTools()).toEqual(["read", "debug", "tui_render"]);

    mockFns.loadSupiConfig.mockReturnValue({ ...ENABLED_CONFIG, tuiRenderTool: false });
    mockFns.defineConfigSettings.mock.calls[0][0].afterPersist?.({
      scope: "project",
      cwd: "/repo",
      trust: fixedSupiProjectTrust(true),
      fieldKey: "tuiRenderTool",
      action: "delete",
      effectiveValue: false,
      effectiveSource: "default",
    });
    expect(pi.getActiveTools()).toEqual(["read", "debug"]);
  });

  it("uses a string enum schema for debug levels", () => {
    const pi = setup();
    const tool = pi.tools[0] as { parameters: { properties: Record<string, unknown> } };
    const level = tool.parameters.properties.level;

    expect(level).toMatchObject({ type: "string", enum: ["debug", "info", "warning", "error"] });
  });

  it("uses the exact Debug Operation ID pattern in the tool schema", () => {
    const pi = setup();
    const tool = pi.tools[0] as { parameters: { properties: Record<string, unknown> } };

    expect(tool.parameters.properties.operationId).toMatchObject({
      type: "string",
      pattern: "^op-[A-Za-z0-9_-]{21}[AQgw]$",
    });
  });

  it("configures the debug registry from merged config on load", () => {
    setup({ enabled: true, agentAccess: "raw", maxEvents: 250 });

    expect(mockFns.configureDebugRegistry).toHaveBeenCalledWith({
      enabled: true,
      agentAccess: "raw",
      maxEvents: 250,
      agentRunRetrospectivesEnabled: false,
      persistLevel: "info",
    });
  });

  it("treats string enabled values explicitly instead of using truthiness", () => {
    setup({ enabled: "false", agentAccess: "raw", maxEvents: 250 });

    expect(mockFns.configureDebugRegistry).toHaveBeenCalledWith({
      enabled: false,
      agentAccess: "raw",
      maxEvents: 250,
      agentRunRetrospectivesEnabled: false,
      persistLevel: "info",
    });
  });

  it("normalizes the Agent Run retrospective opt-in without truthiness", () => {
    setup({
      enabled: true,
      agentAccess: "raw",
      maxEvents: 250,
      agentRunRetrospectivesEnabled: "YES",
    });

    expect(mockFns.configureDebugRegistry).toHaveBeenCalledWith({
      enabled: true,
      agentAccess: "raw",
      maxEvents: 250,
      agentRunRetrospectivesEnabled: true,
      persistLevel: "info",
    });

    mockFns.configureDebugRegistry.mockClear();
    setup({
      enabled: true,
      agentAccess: "raw",
      maxEvents: 250,
      agentRunRetrospectivesEnabled: "false",
    });
    expect(mockFns.configureDebugRegistry).toHaveBeenCalledWith({
      enabled: true,
      agentAccess: "raw",
      maxEvents: 250,
      agentRunRetrospectivesEnabled: false,
      persistLevel: "info",
    });
  });

  it("accepts a valid persistLevel and falls back to info otherwise", () => {
    setup({ ...ENABLED_CONFIG, persistLevel: "warning" });
    expect(mockFns.configureDebugRegistry).toHaveBeenLastCalledWith(
      expect.objectContaining({ persistLevel: "warning" }),
    );

    setup({ ...ENABLED_CONFIG, persistLevel: "verbose" });
    expect(mockFns.configureDebugRegistry).toHaveBeenLastCalledWith(
      expect.objectContaining({ persistLevel: "info" }),
    );
  });

  it("clears events and reapplies config on session_start", () => {
    const pi = setup();

    pi.handlers.get("session_start")?.[0]?.({}, { cwd: "/repo", isProjectTrusted: () => true });

    expect(mockFns.clearDebugEvents).toHaveBeenCalledOnce();
    expect(mockFns.loadSupiConfig).toHaveBeenCalledWith(
      expect.objectContaining({ section: "debug" }),
      "/repo",
      expect.any(Object),
    );
  });

  it("records runtime provenance on session_start only while capture is enabled", async () => {
    const pi = setup();
    const start = pi.handlers.get("session_start")?.[0];

    await start?.({ reason: "reload" }, { cwd: "/repo", isProjectTrusted: () => true });
    expect(mockFns.recordDebugEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "runtime-provenance",
        cwd: "/repo",
        data: { version: "1.2.3", commit: "abc", reason: "reload" },
      }),
    );

    mockFns.recordDebugEvent.mockClear();
    mockFns.isDebugRegistryEnabled.mockReturnValueOnce(false);
    await start?.({ reason: "startup" }, { cwd: "/repo", isProjectTrusted: () => true });
    expect(mockFns.recordDebugEvent).not.toHaveBeenCalled();
  });

  it("logs the load inventory after resource discovery", async () => {
    const pi = setup();

    await pi.handlers.get("resources_discover")?.[0]?.(
      {},
      { cwd: "/repo", isProjectTrusted: () => true },
    );

    expect(mockFns.maybeLogLoadStatus).toHaveBeenCalledWith(pi, "/repo", "resources_discover");
  });

  it("self-registers the session-history skills and the tooling-retro command", async () => {
    const pi = setup();
    const result = (await pi.handlers.get("resources_discover")?.[0]?.(
      {},
      { cwd: "/repo", isProjectTrusted: () => true },
    )) as { promptPaths?: string[]; skillPaths?: string[] } | undefined;

    // The command replaced the prompt template; a template would be shadowed and duplicated.
    expect(result?.promptPaths).toBeUndefined();
    expect(pi.commands.has("supi-tooling-retro")).toBe(true);
    expect(result?.skillPaths).toHaveLength(1);
    const skillDir = result?.skillPaths?.[0] ?? "";
    expect(skillDir).toMatch(/^\//);
    expect(existsSync(join(skillDir, "gather-retrospectives/SKILL.md"))).toBe(true);
    expect(existsSync(join(skillDir, "gather-retrospectives/scripts/collect.mjs"))).toBe(true);
    expect(existsSync(join(skillDir, "session-analytics/scripts/export.mjs"))).toBe(true);
  });

  it("context provider returns aggregate summary without event payloads", () => {
    setup();
    mockFns.getDebugSummary.mockReturnValue({
      total: 3,
      byLevel: { warning: 2, debug: 1 },
      bySource: { lsp: 3 },
    });

    const provider = mockFns.registerContextProvider.mock.calls[0][0];

    expect(provider.getData()).toEqual({
      total: 3,
      "level:warning": 2,
      "level:debug": 1,
      "source:lsp": 3,
    });
  });
});

describe("supi-debug persistence sink", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("persists sanitized debug events through appendEntry and unsubscribes at shutdown", () => {
    const unsubscribe = vi.fn();
    mockFns.subscribeDebugPersistence.mockReturnValue(unsubscribe);
    const piWithSink = setup();
    const sink = mockFns.subscribeDebugPersistence.mock.calls.at(-1)?.[0];
    const event = {
      id: 1,
      timestamp: 1_700_000_000_000,
      source: "agent-run",
      level: "info",
      category: "retrospective",
      message: "Agent Run retrospective captured",
      data: {
        runId: "run-42",
        caller: "delegation",
        retrospective: "Observed friction: API_TOKEN=[REDACTED].",
      },
    };

    sink?.(event);
    expect(piWithSink.appendEntry).toHaveBeenCalledWith("supi-debug-event", event);

    piWithSink.handlers.get("session_shutdown")?.[0]?.();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});

describe("supi-debug settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("registers declarative settings with expected fields and type-driven persistence", () => {
    setup({ enabled: false, agentAccess: "raw", maxEvents: 250 });

    const options = mockFns.defineConfigSettings.mock.calls[0][0];

    // Verify fields are declared declaratively
    expect(options.fields).toHaveLength(6);
    expect(options.fields[0]).toMatchObject({ kind: "boolean", key: "enabled" });
    expect(options.fields[1]).toMatchObject({
      kind: "enum",
      key: "agentAccess",
      values: ["off", "sanitized", "raw"],
    });
    expect(options.fields[2]).toMatchObject({ kind: "number", key: "maxEvents" });
    expect(options.fields[3]).toMatchObject({
      kind: "enum",
      key: "persistLevel",
      values: ["debug", "info", "warning", "error"],
    });
    expect(options.fields[4]).toMatchObject({
      kind: "boolean",
      key: "agentRunRetrospectivesEnabled",
    });
    expect(options.fields[5]).toMatchObject({ kind: "boolean", key: "tuiRenderTool" });

    // Verify afterPersist triggers live sync
    mockFns.configureDebugRegistry.mockClear();
    mockFns.loadSupiConfig.mockReturnValue({
      enabled: true,
      agentAccess: "raw",
      maxEvents: 500,
    });

    options.afterPersist?.({
      scope: "project",
      cwd: "/repo",
      trust: fixedSupiProjectTrust(true),
      fieldKey: "enabled",
      action: "set",
      storedValue: "on",
      effectiveValue: true,
      effectiveSource: "project",
    });

    // afterPersist should call syncLiveDebugRegistry which calls applyDebugConfig → configureDebugRegistry
    expect(mockFns.configureDebugRegistry).toHaveBeenCalled();
  });

  it("reconfigures the live registry on afterPersist", () => {
    setup();

    const options = mockFns.defineConfigSettings.mock.calls[0][0];
    mockFns.configureDebugRegistry.mockClear();
    mockFns.clearDebugEvents.mockClear();
    mockFns.loadSupiConfig.mockReturnValue({
      enabled: false,
      agentAccess: "raw",
      maxEvents: 50,
    });

    options.afterPersist?.({
      scope: "project",
      cwd: "/repo",
      trust: fixedSupiProjectTrust(true),
      fieldKey: "enabled",
      action: "set",
      storedValue: "off",
      effectiveValue: false,
      effectiveSource: "project",
    });

    expect(mockFns.configureDebugRegistry).toHaveBeenCalled();
  });
});

describe("supi-debug command and tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("command reports disabled debugging", async () => {
    const pi = setup({
      enabled: false,
      agentAccess: "sanitized",
      maxEvents: 100,
    });

    const cmd = pi.commands.get("supi-debug") as {
      handler: (
        args: string,
        ctx: { cwd: string; isProjectTrusted: () => boolean },
      ) => Promise<void>;
    };
    await cmd?.handler("", { cwd: "/repo", isProjectTrusted: () => true });

    expect(pi.messages[0]?.content).toContain("disabled");
    expect(mockFns.getDebugEvents).not.toHaveBeenCalled();
  });

  it("command renders sanitized recent events", async () => {
    const pi = setup();
    mockFns.getDebugEvents.mockReturnValue({
      rawAccessDenied: false,
      events: [
        {
          id: 1,
          timestamp: 1_700_000_000_000,
          source: "lsp",
          level: "warning",
          category: "fallback",
          message: "timeout",
          cwd: "/repo",
          data: { command: "git status" },
        },
      ],
    });

    const cmd = pi.commands.get("supi-debug") as {
      handler: (
        args: string,
        ctx: { cwd: string; isProjectTrusted: () => boolean },
      ) => Promise<void>;
    };
    await cmd?.handler("operationId=op-AAAAAAAAAAAAAAAAAAAAAA source=lsp level=warning limit=5", {
      cwd: "/repo",
      isProjectTrusted: () => true,
    });

    expect(mockFns.getDebugEvents).toHaveBeenCalledWith({
      operationId: "op-AAAAAAAAAAAAAAAAAAAAAA",
      source: "lsp",
      level: "warning",
      limit: 5,
    });
    expect(pi.messages[0]?.content).toContain("lsp");
    expect(pi.messages[0]?.content).toContain("git status");
  });

  it("command handles circular and bigint payloads without crashing", async () => {
    const pi = setup();
    const circular: Record<string, unknown> = { count: 1n };
    circular.self = circular;
    mockFns.getDebugEvents.mockReturnValue({
      rawAccessDenied: false,
      events: [
        {
          id: 1,
          timestamp: 1_700_000_000_000,
          source: "lsp",
          level: "warning",
          category: "fallback",
          message: "timeout",
          data: circular,
        },
      ],
    });

    const cmd = pi.commands.get("supi-debug") as {
      handler: (
        args: string,
        ctx: { cwd: string; isProjectTrusted: () => boolean },
      ) => Promise<void>;
    };

    await expect(
      cmd?.handler("source=lsp", { cwd: "/repo", isProjectTrusted: () => true }),
    ).resolves.toBeUndefined();
    expect(pi.messages[0]?.content).toContain('"[Circular]"');
    expect(pi.messages[0]?.content).toContain("1n");
  });

  it("tool denies access when agent access is off", async () => {
    const pi = setup({ enabled: true, agentAccess: "off", maxEvents: 100 });
    const tool = pi.tools[0] as { name: string; execute: (...args: unknown[]) => Promise<unknown> };

    await expect(
      tool?.execute("id", {}, undefined, undefined, { cwd: "/repo", isProjectTrusted: () => true }),
    ).rejects.toThrow("Agent access to SuPi debug events is disabled.");
  });

  it("tool returns sanitized events and reports raw denial", async () => {
    const pi = setup();
    mockFns.getDebugEvents.mockReturnValue({
      rawAccessDenied: true,
      events: [
        {
          id: 1,
          timestamp: 1_700_000_000_000,
          source: "lsp",
          level: "warning",
          category: "fallback",
          message: "timeout",
        },
      ],
    });
    const tool = pi.tools[0] as { name: string; execute: (...args: unknown[]) => Promise<unknown> };

    const result = (await tool?.execute(
      "id",
      { source: "lsp", includeRaw: true },
      undefined,
      undefined,
      { cwd: "/repo", isProjectTrusted: () => true },
    )) as {
      details: { rawAccessDenied: boolean };
      content: Array<{ text: string }>;
    };

    expect(mockFns.getDebugEvents).toHaveBeenCalledWith({
      operationId: undefined,
      source: "lsp",
      level: undefined,
      category: undefined,
      limit: undefined,
      includeRaw: true,
      allowRaw: false,
    });
    expect(result.details.rawAccessDenied).toBe(true);
    expect(result.content[0]?.text).toContain("Raw debug data was requested");
  });

  it("tool requests raw events when raw access is enabled", async () => {
    const pi = setup({ enabled: true, agentAccess: "raw", maxEvents: 100 });
    const tool = pi.tools[0] as { name: string; execute: (...args: unknown[]) => Promise<unknown> };

    await tool?.execute("id", { includeRaw: true }, undefined, undefined, {
      cwd: "/repo",
      isProjectTrusted: () => true,
    });

    expect(mockFns.getDebugEvents).toHaveBeenCalledWith({
      operationId: undefined,
      source: undefined,
      level: undefined,
      category: undefined,
      limit: undefined,
      includeRaw: true,
      allowRaw: true,
    });
  });

  it("tool renders resilient payload formatting for raw events", async () => {
    const pi = setup({ enabled: true, agentAccess: "raw", maxEvents: 100 });
    const circular: Record<string, unknown> = { count: 2n };
    circular.self = circular;
    mockFns.getDebugEvents.mockReturnValue({
      rawAccessDenied: false,
      events: [
        {
          id: 1,
          timestamp: 1_700_000_000_000,
          source: "lsp",
          level: "warning",
          category: "fallback",
          message: "timeout",
          rawData: circular,
        },
      ],
    });
    const tool = pi.tools[0] as { name: string; execute: (...args: unknown[]) => Promise<unknown> };

    const result = (await tool?.execute("id", { includeRaw: true }, undefined, undefined, {
      cwd: "/repo",
      isProjectTrusted: () => true,
    })) as {
      content: Array<{ text: string }>;
    };

    expect(result.content[0]?.text).toContain('"[Circular]"');
    expect(result.content[0]?.text).toContain("2n");
  });
});
