import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createIsolatedChildResources } from "../../src/tool/review_run/child-resources.ts";

describe("createIsolatedResourceLoader", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it("suppresses inherited context and discovered system prompts", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "supi-review-project-"));
    const agentDir = mkdtempSync(join(tmpdir(), "supi-review-agent-"));
    roots.push(cwd, agentDir);
    writeFileSync(join(cwd, "CLAUDE.md"), "project context");
    mkdirSync(join(cwd, ".pi"));
    writeFileSync(join(cwd, ".pi", "SYSTEM.md"), "project replacement");
    writeFileSync(join(cwd, ".pi", "APPEND_SYSTEM.md"), "project appendix");
    writeFileSync(join(agentDir, "AGENTS.md"), "global context");
    writeFileSync(join(agentDir, "SYSTEM.md"), "unintended replacement");
    writeFileSync(join(agentDir, "APPEND_SYSTEM.md"), "unintended appendix");

    const { resourceLoader: loader, settingsManager } = createIsolatedChildResources(
      cwd,
      "owned protocol",
      agentDir,
    );
    await loader.reload();

    expect(settingsManager.getCompactionEnabled()).toBe(true);
    expect(settingsManager.getRetrySettings().enabled).toBe(true);
    expect(loader.getAgentsFiles().agentsFiles).toEqual([]);
    expect(loader.getSystemPrompt()).toBe("owned protocol");
    expect(loader.getAppendSystemPrompt()).toEqual([]);
  });

  it("restores the current round once after compaction removes its message", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "supi-review-compaction-"));
    roots.push(cwd);
    const roundPrompt = `Verify in ${cwd}`;
    const { resourceLoader } = createIsolatedChildResources(cwd, "protocol", cwd, { roundPrompt });
    await resourceLoader.reload();
    const extensions = resourceLoader.getExtensions().extensions;
    const handlers = extensions.flatMap((extension) => extension.handlers.get("context") ?? []);
    const summary = {
      role: "compactionSummary",
      summary: "Old workspace",
      timestamp: 1,
      tokensBefore: 50000,
    };
    const latest = { role: "user", content: "Recovery only", timestamp: 2 };
    let messages: unknown[] = [summary, latest];
    for (let request = 0; request < 2; request++) {
      for (const handler of handlers) {
        const result = (await handler({ type: "context", messages })) as
          | { messages?: unknown[] }
          | undefined;
        messages = result?.messages ?? messages;
      }
      expect(messages).toEqual([
        summary,
        expect.objectContaining({ content: roundPrompt }),
        latest,
      ]);
    }
  });

  it("loads explicit codemode and headless inspection factories without ambient extensions", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "supi-review-codemode-project-"));
    const agentDir = mkdtempSync(join(tmpdir(), "supi-review-codemode-agent-"));
    roots.push(cwd, agentDir);
    mkdirSync(join(cwd, ".pi", "extensions"), { recursive: true });
    writeFileSync(
      join(cwd, ".pi", "extensions", "ambient.ts"),
      'export default (pi) => pi.registerTool({ name: "ambient_bypass" });',
    );

    const { resourceLoader: loader, settingsManager } = createIsolatedChildResources(
      cwd,
      "owned protocol",
      agentDir,
      { headlessInspection: true, codemode: true },
    );
    await loader.reload();

    const extensions = loader.getExtensions().extensions;
    const registeredTools = extensions.flatMap((extension) =>
      [...extension.tools.values()].map(({ definition }) => definition),
    );
    const codemode = registeredTools.find((tool) => tool.name === "codemode");

    expect(extensions).toHaveLength(7);
    expect(extensions.some((extension) => extension.path.includes("supi-pi-patches"))).toBe(true);
    expect(
      extensions.some((extension) => extension.path.includes("supi-code-intelligence-headless")),
    ).toBe(true);
    expect(registeredTools.map((tool) => tool.name)).toContain("codemode");
    expect(registeredTools.map((tool) => tool.name)).not.toContain("ambient_bypass");
    expect(registeredTools.map((tool) => tool.name)).not.toContain("tool_search");
    expect(
      registeredTools.filter(
        (tool) =>
          tool.name !== "codemode" &&
          (tool.exposure === "codemode" || tool.exposure === "deferred"),
      ),
    ).toEqual([]);
    expect(codemode?.description).toContain("classifiers and image generation");
    expect(codemode?.exposure).toBe("model-only");
    expect(settingsManager.getCompactionEnabled()).toBe(true);
  });

  it("does not load codemode without the Reviewer opt-in", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "supi-review-no-codemode-project-"));
    const agentDir = mkdtempSync(join(tmpdir(), "supi-review-no-codemode-agent-"));
    roots.push(cwd, agentDir);

    const { resourceLoader: loader } = createIsolatedChildResources(
      cwd,
      "owned protocol",
      agentDir,
      {
        headlessInspection: true,
      },
    );
    await loader.reload();

    const registeredTools = loader
      .getExtensions()
      .extensions.flatMap((extension) => [...extension.tools.keys()]);
    expect(registeredTools).not.toContain("codemode");
    expect(registeredTools).not.toContain("tool_search");
  });
});
