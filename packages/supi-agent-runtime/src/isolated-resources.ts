import {
  createCodemodeExtension,
  DefaultResourceLoader,
  getAgentDir,
  type InlineExtension,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { registerBashTimeoutGuard } from "@mrclrchtr/supi-core/bash-timeout";
import type { ChildWebToolName, ChildWebToolProvision } from "@mrclrchtr/supi-core/session";
import { registerPiPatches } from "@mrclrchtr/supi-pi-patches/api";
import { registerPromptDebug } from "./debug-prompt.ts";
import { registerToolRules } from "./tool-rules.ts";

/** One instruction file passed into an isolated Agent Run, as Pi's context files. */
export interface AgentRunInstructionFile {
  readonly path: string;
  readonly content: string;
}

/** Caller policy for {@link createIsolatedAgentResources}. */
export interface IsolatedAgentResourceOptions {
  readonly cwd: string;
  /** Pi agent directory; defaults to {@link resolveAgentRunAgentDir}. */
  readonly agentDir?: string;
  /** Project-trust decision of the containing session. */
  readonly projectTrusted: boolean;
  /**
   * Complete child system prompt. `undefined` keeps Pi's native prompt; ambient `SYSTEM.md`
   * and `APPEND_SYSTEM.md` files are never loaded either way.
   */
  readonly systemPrompt: string | undefined;
  /** Instruction files to supply as context files; default none. */
  readonly instructionFiles?: readonly AgentRunInstructionFile[];
  /** Load Pi codemode in `on` mode with auxiliary models. */
  readonly codemode?: boolean;
  /** Session-provided Web tools and the subset this child receives. */
  readonly webTools?: {
    readonly provision: ChildWebToolProvision;
    readonly toolNames: readonly ChildWebToolName[];
  };
  /** Caller-owned extensions, such as headless Code Intelligence or package tools. */
  readonly extensions?: readonly InlineExtension[];
  /**
   * `SKILL.md` files the child may use; default none. Callers resolve them from skills the
   * containing session has loaded, so the child never discovers ambient skills itself.
   */
  readonly skillPaths?: readonly string[];
}

/** Resource and settings policy for one isolated Agent Run. */
export interface IsolatedAgentResources {
  readonly resourceLoader: DefaultResourceLoader;
  readonly settingsManager: SettingsManager;
  readonly agentDir: string;
}

/** Return the Pi agent directory used by the current Pi installation. */
export function resolveAgentRunAgentDir(): string {
  return process.env.PI_CODING_AGENT_DIR || getAgentDir();
}

/**
 * Build the resources of one isolated Agent Run: no ambient extensions, skills, prompt
 * templates, themes, context files, or discovered system prompts; only the caller's `skillPaths`
 * load as skills. Every child gets shell hints and the active tools' usage rules, which Pi omits
 * under a custom prompt. `bash` calls without `timeout` get the configured default, so a hung
 * command cannot block a run. Compaction is a safety net for a full context window and retries ride out transient provider
 * failures; the runtime records each compaction of a registered run as a Debug event, and
 * each turn's system prompt as a `debug`-level Debug event.
 *
 * Callers own the prompt, the instruction files, and the capability-bearing extensions.
 */
export function createIsolatedAgentResources(
  options: IsolatedAgentResourceOptions,
): IsolatedAgentResources {
  const agentDir = options.agentDir ?? resolveAgentRunAgentDir();
  const settingsManager = SettingsManager.inMemory(
    { compaction: { enabled: true }, retry: { enabled: true } },
    { projectTrusted: options.projectTrusted },
  );
  const instructionFiles = (options.instructionFiles ?? []).map((file) => ({
    path: file.path,
    content: file.content,
  }));
  const webToolNames = options.webTools?.toolNames ?? [];
  const extensionFactories: InlineExtension[] = [
    { name: "supi-pi-patches", factory: registerPiPatches },
    {
      name: "supi-bash-timeout",
      factory: (pi) => registerBashTimeoutGuard(pi, { origin: "agent-run" }),
    },
    ...(options.extensions ?? []),
    ...(options.codemode ? [createCodemodeExtension({ models: true, mode: "on" })] : []),
    ...(options.webTools && webToolNames.length > 0
      ? [
          {
            name: "supi-web-child",
            factory: options.webTools.provision.createFactory(webToolNames),
          },
        ]
      : []),
    // Last: renders the rules after every other extension adjusted them in `before_agent_start`.
    { name: "supi-agent-tool-rules", factory: registerToolRules },
    { name: "supi-agent-run-prompt-debug", factory: registerPromptDebug },
  ];
  const resourceLoader = new DefaultResourceLoader({
    cwd: options.cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    extensionFactories,
    noSkills: true,
    // With noSkills, Pi loads exactly these paths and discovers nothing else.
    additionalSkillPaths: [...(options.skillPaths ?? [])],
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    agentsFilesOverride: () => ({ agentsFiles: instructionFiles }),
    // A literal sentinel source keeps Pi from discovering ambient SYSTEM.md files.
    systemPrompt: options.systemPrompt ?? "",
    appendSystemPrompt: [],
    systemPromptOverride: () => options.systemPrompt,
    appendSystemPromptOverride: () => [],
  });
  return { resourceLoader, settingsManager, agentDir };
}
