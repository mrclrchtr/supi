// A real Pi AgentSession with a scripted faux provider, for integration tests that run tools
// through Pi's full prompt path: before_agent_start, the prompt and tool loadout (including
// codemode's prepareLoadout), the recorded transcript system messages, and tool hooks.
//
// `session.agent.prompt()` skips that path; it sends the current tools without recording a
// system message or running before_agent_start. Prompt through this helper instead.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  InMemoryCredentialStore,
  InMemoryModelsStore,
  type JsonObject,
  type ToolResultMessage,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import {
  type AgentSession,
  type AgentSessionRuntime,
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createCodemodeExtension,
  DefaultResourceLoader,
  type ExtensionFactory,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ToolRenderers,
} from "@earendil-works/pi-coding-agent";

type Settings = NonNullable<Parameters<typeof SettingsManager.inMemory>[0]>;

export interface OfflineSessionOptions {
  /** Extension factories to load besides Pi's codemode extension. */
  extensionFactories: ExtensionFactory[];
  /** Working directory; default: a new temporary directory removed by `dispose()`. */
  cwd?: string;
  /** Agent directory for config and stores; default: `cwd`. */
  agentDir?: string;
  /** Settings merged over the defaults (`+codemode`, no compaction, no retry). */
  settings?: Settings;
  /** Optional Pi extension bindings, e.g. TUI mode with an in-memory UI context. */
  bindings?: Parameters<AgentSession["bindExtensions"]>[0];
}

export interface CallToolOptions {
  /** Observe the request that produced the tool call, as the provider receives it. */
  onRequest?: (context: TranscriptContext) => void;
  /** Additional provider steps between the outer tool call and the final reply.
   * All sessions using this provider consume steps in request order, including child sessions.
   */
  responses?: readonly FauxResponseStep[];
}

export interface OfflineSession {
  session: AgentSession;
  cwd: string;
  /**
   * Send one prompt through `AgentSession.prompt()`, optionally scripting intermediate
   * requests. Returns the result message of the first (outer) tool call.
   */
  callTool(name: string, args: JsonObject, options?: CallToolOptions): Promise<ToolResultMessage>;
  /** `callTool("codemode", { code })`. */
  runScript(code: string, options?: CallToolOptions): Promise<ToolResultMessage>;
  /** Resolve a registered tool through Pi's renderer chain without drawing a screen. */
  resolveToolRenderers(name: string): ToolRenderers | undefined;
  /** Await Pi's session_shutdown handlers before removing a helper-owned workspace. */
  dispose(): Promise<void>;
}

async function openRuntime(
  options: OfflineSessionOptions,
  cwd: string,
  faux: ReturnType<typeof fauxProvider>,
) {
  const agentDir = options.agentDir ?? cwd;
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsStore: new InMemoryModelsStore(),
    modelsPath: null,
    allowModelNetwork: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.inMemory({
    defaultTools: ["+codemode"],
    compaction: { enabled: false },
    retry: { enabled: false },
    ...options.settings,
  });
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    extensionFactories: [createCodemodeExtension(), ...options.extensionFactories],
  });
  await resourceLoader.reload();
  const services = {
    cwd,
    agentDir,
    modelRuntime,
    settingsManager,
    resourceLoader,
    diagnostics: [],
  };
  return createAgentSessionRuntime(
    async ({ sessionManager, sessionStartEvent }) => ({
      ...(await createAgentSessionFromServices({
        services,
        model: faux.getModel(),
        sessionManager,
        sessionStartEvent,
      })),
      services,
      diagnostics: services.diagnostics,
    }),
    { cwd, agentDir, sessionManager: SessionManager.inMemory(cwd) },
  );
}

/** Create a Pi session that runs tools offline through Pi's full prompt path. */
export async function createOfflineSession(
  options: OfflineSessionOptions,
): Promise<OfflineSession> {
  const faux = fauxProvider();
  const ownsCwd = options.cwd === undefined;
  const cwd = options.cwd ?? (await mkdtemp(join(tmpdir(), "supi-offline-session-")));
  let runtime: AgentSessionRuntime | undefined;
  async function shutdown() {
    try {
      await runtime?.dispose();
    } catch (error) {
      // A throwing onError listener can interrupt Pi before it disconnects the session.
      runtime?.session.dispose();
      throw error;
    } finally {
      if (ownsCwd) await rm(cwd, { recursive: true, force: true });
    }
  }
  let disposal: Promise<void> | undefined;
  const dispose = () => {
    disposal ??= shutdown();
    return disposal;
  };
  try {
    runtime = await openRuntime(options, cwd, faux);
    await runtime.session.bindExtensions(options.bindings ?? {});
  } catch (error) {
    // Binding can fail after session_start has already acquired resources.
    await dispose().catch((cleanupError) => {
      throw new AggregateError([error, cleanupError], "Offline session setup and cleanup failed", {
        cause: error,
      });
    });
    throw error;
  }

  const { session } = runtime;
  let calls = 0;
  const callTool = async (
    name: string,
    args: JsonObject,
    callOptions: CallToolOptions = {},
  ): Promise<ToolResultMessage> => {
    const id = `call-${++calls}`;
    faux.setResponses([
      (context) => {
        callOptions.onRequest?.(context);
        return fauxAssistantMessage(fauxToolCall(name, args, { id }), { stopReason: "toolUse" });
      },
      ...(callOptions.responses ?? []),
      fauxAssistantMessage("done"),
    ]);
    await session.prompt(`Run offline tool call ${id}`);
    const result = session.messages.find(
      (message): message is ToolResultMessage =>
        message.role === "toolResult" && message.toolCallId === id,
    );
    if (!result) throw new Error(`Missing ${name} result for ${id}`);
    return result;
  };

  return {
    session,
    cwd,
    callTool,
    runScript: (code, callOptions) => callTool("codemode", { code }, callOptions),
    resolveToolRenderers: (name) =>
      session.extensionRunner.resolveToolRenderers(name, () => session.getToolDefinition(name)),
    dispose,
  };
}
