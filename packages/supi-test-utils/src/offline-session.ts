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
  createAgentSession,
  createCodemodeExtension,
  DefaultResourceLoader,
  type ExtensionFactory,
  ModelRuntime,
  SessionManager,
  SettingsManager,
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
}

export interface CallToolOptions {
  /** Observe the request that produced the tool call, as the provider receives it. */
  onRequest?: (context: TranscriptContext) => void;
}

export interface OfflineSession {
  session: AgentSession;
  cwd: string;
  /**
   * Send one prompt through `AgentSession.prompt()`. The first response calls `name` with
   * `args`, the next one ends the turn. Returns the result message of that tool call.
   */
  callTool(name: string, args: JsonObject, options?: CallToolOptions): Promise<ToolResultMessage>;
  /** `callTool("codemode", { code })`. */
  runScript(code: string, options?: CallToolOptions): Promise<ToolResultMessage>;
  dispose(): Promise<void>;
}

/** Create a Pi session that runs tools offline through Pi's full prompt path. */
export async function createOfflineSession(
  options: OfflineSessionOptions,
): Promise<OfflineSession> {
  const ownsCwd = options.cwd === undefined;
  const cwd = options.cwd ?? (await mkdtemp(join(tmpdir(), "supi-offline-session-")));
  const agentDir = options.agentDir ?? cwd;
  const faux = fauxProvider();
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
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    model: faux.getModel(),
    modelRuntime,
    settingsManager,
    resourceLoader,
    sessionManager: SessionManager.inMemory(cwd),
  });
  await session.bindExtensions({});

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
    dispose: async () => {
      session.dispose();
      if (ownsCwd) await rm(cwd, { recursive: true, force: true });
    },
  };
}
