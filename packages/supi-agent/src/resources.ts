import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProjectContextFiles } from "@earendil-works/pi-coding-agent";
import {
  type AgentSessionInputs,
  createAmbientAgentResources,
  createIsolatedAgentResources,
  resolveAgentRunAgentDir,
} from "@mrclrchtr/supi-agent-runtime/api";
import headlessInspectionProfile from "@mrclrchtr/supi-code-intelligence/headless";
import {
  AMBIENT_EXCLUDED_TOOLS,
  effectiveCapabilities,
  selectedWebCapabilities,
  toAgentToolNames,
  usesHeadlessInspection,
} from "./capabilities.ts";
import { realpathOrResolve } from "./path.ts";
import { registerGitTool } from "./tool/git/register.ts";
import type { AgentProfile, AgentSessionInputOptions, AgentSystemPrompt } from "./types.ts";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packageProfilesRoot = resolve(packageRoot, "profiles");

/**
 * Build the session policy for one profile: in-memory and free of ambient resources for a fixed
 * capability list, or with the discovered resources of the cwd for an Ambient Capability Policy.
 */
export function createAgentSessionInputs(options: AgentSessionInputOptions): AgentSessionInputs {
  const profileTools = options.profile.manifest.tools;
  if (profileTools === "ambient") return createAmbientSessionInputs(options);
  const webTools = selectedWebCapabilities(profileTools).filter((tool) =>
    options.webTools?.toolNames.includes(tool),
  );
  const tools = effectiveCapabilities(profileTools, webTools);
  const { resourceLoader, settingsManager } = createIsolatedAgentResources({
    cwd: options.cwd,
    agentDir: options.agentDir,
    projectTrusted: options.projectTrusted,
    systemPrompt: resolveSystemPrompt(options.profile),
    instructionFiles: selectInstructionFiles(options.profile, options.cwd, options.agentDir),
    codemode: profileTools.includes("codemode"),
    ...(options.webTools ? { webTools: { provision: options.webTools, toolNames: webTools } } : {}),
    ...(options.skillPaths ? { skillPaths: options.skillPaths } : {}),
    extensions: [
      ...(usesHeadlessInspection(profileTools)
        ? [{ name: "supi-code-intelligence-headless", factory: headlessInspectionProfile }]
        : []),
      ...(profileTools.includes("git")
        ? [{ name: "supi-agent-git", factory: registerGitTool }]
        : []),
    ],
  });

  const customTools = options.customTools ?? [];
  return {
    cwd: options.cwd,
    model: options.model,
    providerAuthority: options.providerAuthority,
    thinkingLevel: options.thinkingLevel,
    tools: Object.freeze([...toAgentToolNames(tools), ...customTools.map((tool) => tool.name)]),
    ...(customTools.length > 0 ? { customTools: Object.freeze([...customTools]) } : {}),
    resourceLoader,
    settingsManager,
    agentDir: options.agentDir,
  };
}

/**
 * An Ambient Capability Policy run keeps Pi's initial tool selection of the discovered resources
 * and drops only the user-facing and Delegation tools (ADR 0019). Web tools, headless Code
 * Intelligence, and package tools are not injected: discovery supplies what the session has.
 */
function createAmbientSessionInputs(options: AgentSessionInputOptions): AgentSessionInputs {
  const { resourceLoader, settingsManager, startupWork } = createAmbientAgentResources({
    cwd: options.cwd,
    agentDir: options.agentDir,
    projectTrusted: options.projectTrusted,
    systemPrompt: resolveSystemPrompt(options.profile),
    instructionFiles: selectInstructionFiles(options.profile, options.cwd, options.agentDir),
  });
  return {
    cwd: options.cwd,
    model: options.model,
    providerAuthority: options.providerAuthority,
    thinkingLevel: options.thinkingLevel,
    excludeTools: AMBIENT_EXCLUDED_TOOLS,
    ...(startupWork ? { startupWork } : {}),
    resourceLoader,
    settingsManager,
    agentDir: options.agentDir,
  };
}

/** Return the agent directory used by the current Pi installation. */
export function resolveAgentDirectory(): string {
  return resolveAgentRunAgentDir();
}

/** Select only the explicitly requested global/project instruction files. */
export function selectInstructionFiles(
  profile: AgentProfile,
  cwd: string,
  agentDir: string,
): Array<{ path: string; content: string }> {
  const scopes = new Set(profile.manifest.instructionScopes);
  if (scopes.size === 0) return [];
  const resolvedAgentDir = realpathOrResolve(agentDir);
  const files = loadProjectContextFiles({ cwd, agentDir });
  return files.filter((file) => {
    const isGlobal = realpathOrResolve(dirname(file.path)) === resolvedAgentDir;
    return (isGlobal && scopes.has("global")) || (!isGlobal && scopes.has("project"));
  });
}

/** Resolve a complete prompt from the profile's independent prompt policy. */
export function resolveSystemPrompt(profile: AgentProfile): string | undefined {
  const selector = profile.manifest.systemPrompt;
  if (selector === "native") return undefined;
  if (selector === "custom") return profile.customSystemPrompt;
  return readPackagePrompt(selector);
}

function readPackagePrompt(selector: AgentSystemPrompt): string {
  const id = selector.slice("supi:".length);
  return readFileSync(resolve(packageProfilesRoot, id, "SYSTEM.md"), "utf8");
}

/** Human-readable package prompt asset path, kept out of model-facing diagnostics. */
export function packagePromptPath(
  selector: Exclude<AgentSystemPrompt, "native" | "custom">,
): string {
  return resolve(packageProfilesRoot, selector.slice("supi:".length), "SYSTEM.md");
}
