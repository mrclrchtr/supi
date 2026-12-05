import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentProfile } from "../../src/api.ts";
import {
  createAgentSessionInputs,
  packagePromptPath,
  selectInstructionFiles,
} from "../../src/api.ts";

const temporaryDirectories: string[] = [];
const providerAuthority = {
  getProvider: () => undefined,
  getProviderAuth: async () => undefined,
};

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function setup(): Promise<{
  root: string;
  agentDir: string;
  project: string;
  profile: AgentProfile;
}> {
  const root = await mkdtemp(join(tmpdir(), "supi-agent-resources-"));
  temporaryDirectories.push(root);
  const agentDir = join(root, "agent");
  const project = join(root, "project");
  await mkdir(agentDir, { recursive: true });
  await mkdir(project, { recursive: true });
  await writeFile(join(agentDir, "AGENTS.md"), "global instructions", "utf8");
  await writeFile(join(project, "CLAUDE.md"), "project instructions", "utf8");
  await writeFile(join(agentDir, "SYSTEM.md"), "ambient system prompt", "utf8");
  const profile: AgentProfile = {
    id: "custom",
    source: "global",
    directory: join(agentDir, "supi", "agents", "custom"),
    manifest: {
      description: "custom",
      tools: ["read"],
      systemPrompt: "custom",
      instructionScopes: ["global", "project"],
    },
    customSystemPrompt: "complete custom prompt",
  };
  return { root, agentDir, project, profile };
}

describe("profile resource policy", () => {
  it("resolves package prompt assets by their package prompt ID", () => {
    expect(
      packagePromptPath("supi:explore").endsWith(join("profiles", "explore", "SYSTEM.md")),
    ).toBe(true);
  });

  it("loads only selected instruction scopes and excludes Pi system files", async () => {
    const setupState = await setup();
    const files = selectInstructionFiles(
      setupState.profile,
      setupState.project,
      setupState.agentDir,
    );
    expect(files.map((file) => file.content)).toEqual([
      "global instructions",
      "project instructions",
    ]);

    const inputs = createAgentSessionInputs({
      cwd: setupState.project,
      agentDir: setupState.agentDir,
      projectTrusted: true,
      providerAuthority,
      model: { provider: "openai", id: "gpt-5", reasoning: false } as never,
      thinkingLevel: "off",
      profile: setupState.profile,
    });

    await inputs.resourceLoader.reload();
    expect(
      inputs.resourceLoader
        .getExtensions()
        .extensions.flatMap((extension) => [...extension.tools.keys()]),
    ).not.toContain("codemode");
    expect(inputs.resourceLoader.getSystemPrompt()).toBe("complete custom prompt");
    expect(inputs.resourceLoader.getAppendSystemPrompt()).toEqual([]);
    expect(inputs.resourceLoader.getAgentsFiles().agentsFiles.map((file) => file.content)).toEqual(
      files.map((file) => file.content),
    );
    expect(inputs.resourceLoader.getSkills().skills).toEqual([]);
    expect(inputs.resourceLoader.getPrompts().prompts).toEqual([]);
    expect(inputs.resourceLoader.getThemes().themes).toEqual([]);

    const nativeInputs = createAgentSessionInputs({
      cwd: setupState.project,
      agentDir: setupState.agentDir,
      projectTrusted: true,
      providerAuthority,
      model: inputs.model,
      thinkingLevel: inputs.thinkingLevel,
      profile: {
        ...setupState.profile,
        manifest: { ...setupState.profile.manifest, systemPrompt: "native" },
      },
    });
    await nativeInputs.resourceLoader.reload();
    expect(nativeInputs.resourceLoader.getSystemPrompt()).toBeUndefined();
    expect(nativeInputs.resourceLoader.getSystemPromptSource()).toBeUndefined();
  });

  it("loads the discovered extensions and skills for an Ambient Capability Policy, never writing settings", async () => {
    const { agentDir, project, profile } = await setup();
    await mkdir(join(agentDir, "extensions"), { recursive: true });
    await writeFile(join(agentDir, "extensions", "probe.js"), "export default function () {}\n");
    await mkdir(join(agentDir, "skills", "demo"), { recursive: true });
    await writeFile(
      join(agentDir, "skills", "demo", "SKILL.md"),
      "---\nname: demo\ndescription: Demo skill.\n---\nDemo.\n",
    );
    await mkdir(join(agentDir, "prompts"), { recursive: true });
    await writeFile(join(agentDir, "prompts", "hello.md"), "Hello prompt.\n");
    await writeFile(join(agentDir, "APPEND_SYSTEM.md"), "ambient append prompt");
    const settings = '{ "defaultThinkingLevel": "low" }\n';
    await writeFile(join(agentDir, "settings.json"), settings);

    const inputs = createAgentSessionInputs({
      cwd: project,
      agentDir,
      projectTrusted: true,
      providerAuthority,
      model: { provider: "openai", id: "gpt-5", reasoning: false } as never,
      thinkingLevel: "off",
      profile: {
        ...profile,
        manifest: { ...profile.manifest, tools: "ambient", systemPrompt: "supi:full" },
      },
    });

    expect(inputs.tools).toBeUndefined();
    expect(inputs.excludeTools).toEqual(
      expect.arrayContaining([
        "ask_user",
        "agent_run",
        "agent_result",
        "agent_cancel",
        "agent_list",
      ]),
    );
    await inputs.resourceLoader.reload();
    const { extensions, errors } = inputs.resourceLoader.getExtensions();
    // Pi's jiti loader cannot run under Vitest, so an attempted load is the evidence of discovery.
    const discovered = [...extensions, ...errors].map((extension) => extension.path);
    expect(discovered.some((path) => path.endsWith("probe.js"))).toBe(true);
    expect(extensions.flatMap((extension) => [...extension.tools.keys()])).toContain("codemode");
    expect(inputs.resourceLoader.getSkills().skills.map((skill) => skill.name)).toContain("demo");
    expect(inputs.resourceLoader.getPrompts().prompts).toEqual([]);
    expect(inputs.resourceLoader.getAppendSystemPrompt()).toEqual([]);
    expect(inputs.resourceLoader.getSystemPrompt()).toContain("tools, extensions, and skills");
    expect(inputs.resourceLoader.getAgentsFiles().agentsFiles.map((file) => file.content)).toEqual([
      "global instructions",
      "project instructions",
    ]);
    expect(inputs.settingsManager.getSettings().defaultThinkingLevel).toBe("low");
    inputs.settingsManager.setDefaultThinkingLevel("high");
    await inputs.settingsManager.flush();
    expect(await readFile(join(agentDir, "settings.json"), "utf8")).toBe(settings);
  });

  it("loads headless Code Intelligence and codemode only for an opted-in profile", async () => {
    const profile: AgentProfile = {
      id: "codemode",
      source: "global",
      directory: "/profiles/codemode",
      manifest: {
        description: "codemode",
        tools: ["read", "code_find", "codemode"],
        systemPrompt: "native",
        instructionScopes: [],
      },
    };
    const inputs = createAgentSessionInputs({
      cwd: "/project",
      agentDir: "/agent",
      projectTrusted: false,
      providerAuthority,
      model: { provider: "openai", id: "gpt-5", reasoning: false } as never,
      thinkingLevel: "off",
      profile,
    });

    await inputs.resourceLoader.reload();
    const extensions = inputs.resourceLoader.getExtensions().extensions;
    const registeredTools = extensions.flatMap((extension) => [...extension.tools.keys()]);
    expect(inputs.tools).toEqual(["read", "code_find", "codemode"]);
    expect(registeredTools).toContain("codemode");
    expect(registeredTools).toContain("code_find");
    expect(registeredTools).toContain("code_resolve");
    // Headless Code Intelligence, codemode, and the tool-free Pi patches and tool rules.
    expect(extensions).toHaveLength(6);
    expect(extensions.some((extension) => extension.path.includes("supi-pi-patches"))).toBe(true);
  });

  it("receives only allowed Web Conditional Capabilities that the containing session provides", async () => {
    const profile: AgentProfile = {
      id: "web",
      source: "global",
      directory: "/profiles/web",
      manifest: {
        description: "web",
        tools: ["read", "web_fetch_md", "web_search", "web_docs_fetch"],
        systemPrompt: "native",
        instructionScopes: [],
      },
    };
    const requested: string[][] = [];
    const base = {
      cwd: "/project",
      agentDir: "/agent",
      projectTrusted: false,
      providerAuthority,
      model: { provider: "openai", id: "gpt-5", reasoning: false } as never,
      thinkingLevel: "off" as const,
      profile,
    };

    const withoutWeb = createAgentSessionInputs(base);
    expect(withoutWeb.tools).toEqual(["read"]);

    const inputs = createAgentSessionInputs({
      ...base,
      webTools: {
        toolNames: ["web_fetch_md", "web_docs_search", "web_docs_fetch"],
        createFactory: (names) => {
          requested.push([...names]);
          return (pi) => {
            for (const name of names) {
              pi.registerTool({
                name,
                label: name,
                description: name,
                parameters: { type: "object", properties: {} } as never,
                execute: async () => ({ content: [], details: {} }),
              });
            }
          };
        },
      },
    });
    await inputs.resourceLoader.reload();
    const registered = inputs.resourceLoader
      .getExtensions()
      .extensions.flatMap((extension) => [...extension.tools.keys()]);

    expect(inputs.tools).toEqual(["read", "web_fetch_md", "web_docs_fetch"]);
    expect(requested).toEqual([["web_fetch_md", "web_docs_fetch"]]);
    expect(registered).toEqual(["web_fetch_md", "web_docs_fetch"]);
  });

  it("excludes ambient instructions when the profile selects no instruction scopes", async () => {
    const { profile, project, agentDir } = await setup();
    const inputs = createAgentSessionInputs({
      cwd: project,
      agentDir,
      projectTrusted: true,
      providerAuthority,
      model: { provider: "openai", id: "gpt-5", reasoning: false } as never,
      thinkingLevel: "off",
      profile: {
        ...profile,
        manifest: { ...profile.manifest, instructionScopes: [] },
      },
    });

    await inputs.resourceLoader.reload();
    expect(inputs.resourceLoader.getAgentsFiles().agentsFiles).toEqual([]);
    expect(inputs.resourceLoader.getSystemPrompt()).toBe("complete custom prompt");
    expect(inputs.resourceLoader.getAppendSystemPrompt()).toEqual([]);
  });

  it("keeps the package-owned Code Intelligence profile headless", async () => {
    const profile: AgentProfile = {
      id: "inspect",
      source: "package",
      directory: "/profiles/inspect",
      manifest: {
        description: "inspect",
        tools: ["code_resolve"],
        systemPrompt: "native",
        instructionScopes: [],
      },
    };
    const inputs = createAgentSessionInputs({
      cwd: "/project",
      agentDir: "/agent",
      projectTrusted: false,
      providerAuthority,
      model: { provider: "openai", id: "gpt-5", reasoning: false } as never,
      thinkingLevel: "off",
      profile,
    });

    await inputs.resourceLoader.reload();
    const extensions = inputs.resourceLoader.getExtensions().extensions;
    const toolExtensions = extensions.filter((extension) => extension.tools.size > 0);
    expect(toolExtensions).toHaveLength(1);
    expect(
      [...toolExtensions[0].tools.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    ).toEqual([
      "code_find",
      "code_graph",
      "code_health",
      "code_inspect",
      "code_orientation",
      "code_resolve",
    ]);
    expect(inputs.tools).toEqual(["code_resolve"]);
  });
});
