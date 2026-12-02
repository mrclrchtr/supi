import { readFile } from "node:fs/promises";
import { getCurrentTools, type TranscriptContext } from "@earendil-works/pi-ai";
import type { ToolResultEvent } from "@earendil-works/pi-coding-agent";
import {
  clearRegisteredContextProviders,
  registerContextProvider,
} from "@mrclrchtr/supi-core/context";
import { createOfflineSession } from "@mrclrchtr/supi-test-utils/session";
import { Value } from "typebox/value";
import { expect, it, vi } from "vitest";
import extension from "../../src/extension.ts";
import type { ContextReportOutput } from "../../src/tool/context_report/result-schema.ts";

// Enable the load-time gate without changing the parent process's project config.
vi.mock("../../src/config.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/config.ts")>()),
  loadContextConfig: () => ({ agentToolEnabled: true }),
}));

it("routes actual snapshot, attribution, and file metadata through default codemode and rejects thrown failures", async () => {
  const events: ToolResultEvent[] = [];
  const spillPaths: string[] = [];
  const offline = await createOfflineSession({
    extensionFactories: [
      extension,
      (pi) => {
        pi.on("tool_result", (event) => {
          if (event.toolName !== "context_report") return;
          events.push(event);
          const data = event.structuredContent as ContextReportOutput | undefined;
          if (data && "attributionFile" in data) spillPaths.push(data.attributionFile.path);
        });
      },
    ],
  });
  const { session } = offline;
  try {
    // The declarations of the request that ran the script, which context_report reports on.
    let sentDeclarations: Array<[string, number]> = [];
    const recordDeclarations = (context: TranscriptContext) => {
      sentDeclarations = getCurrentTools(context.messages).map((tool) => [
        tool.name,
        Math.ceil(JSON.stringify(tool).length / 4),
      ]);
    };
    async function runScript(code: string, onRequest?: (context: TranscriptContext) => void) {
      const result = await offline.runScript(code, { onRequest });
      expect(result.isError).toBe(false);
      return result.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n");
    }

    const inline = await runScript(
      `
      const snapshot = await tools.context_report({});
      const full = await tools.context_report({ mode: "full" });
      return { capacity: typeof snapshot.headroomTokens === "number",
        pressure: typeof snapshot.pressurePercent === "number", model: snapshot.modelName,
        systemPrompt: typeof full.attribution.categories.systemPrompt === "number",
        declarations: full.attribution.toolDeclarations.map(tool => [tool.name, tool.tokens]),
        sections: full.attribution.promptSections.map(section => section.name),
        calibrationFactor: full.attribution.calibrationFactor,
        descriptionsExcluded: full.attribution.toolDeclarations.every(tool => !("description" in tool)) };
    `,
      recordDeclarations,
    );
    expect(inline).toContain('"capacity":true,"pressure":true');
    expect(inline).toContain('"systemPrompt":true');
    expect(inline).toContain('"descriptionsExcluded":true');
    expect(inline).toContain(`"model":${JSON.stringify(session.model?.name)}`);
    const attribution = JSON.parse(inline.slice(inline.indexOf("{"))) as {
      declarations: Array<[string, number]>;
      sections: string[];
      calibrationFactor: number | null;
    };
    // The faux provider reports usage, so declarations carry the (rounded) calibration factor.
    const factor = attribution.calibrationFactor ?? 1;
    const sent = new Map(sentDeclarations);
    expect(sent.size).toBeGreaterThan(0);
    expect(new Set(attribution.declarations.map(([name]) => name))).toEqual(new Set(sent.keys()));
    for (const [name, tokens] of attribution.declarations) {
      const expected = (sent.get(name) ?? 0) * factor;
      // The reported factor is rounded to two decimals.
      expect(Math.abs(tokens - expected)).toBeLessThanOrEqual(1 + 0.005 * expected);
    }
    expect(attribution.sections).toEqual(expect.arrayContaining(["preamble", "tools", "rules"]));

    // Seed existing injected-file observations, not a fabricated context_report result.
    session.sessionManager.appendMessage({
      role: "toolResult",
      toolCallId: "injected-fixture",
      toolName: "read",
      isError: false,
      content: [
        {
          type: "text",
          text: Array.from(
            { length: 1000 },
            (_, turn) =>
              `<extension-context source="supi-claude-md" file="/project/資料-${turn}.ts" turn="${turn}">body</extension-context>`,
          ).join("\n"),
        },
      ],
      timestamp: Date.now(),
    });
    const spilled = await runScript(`
      const full = await tools.context_report({ mode: "full" });
      return { path: full.attributionFile.path, bytes: full.attributionFile.bytes,
        capacity: typeof full.usedTokens === "number", noInlineAttribution: !("attribution" in full) };
    `);
    expect(spilled).toContain('"capacity":true,"noInlineAttribution":true');
    expect(spillPaths).toHaveLength(1);
    const path = spillPaths[0];
    if (!path) throw new Error("Missing attribution file");
    const saved = await readFile(path, "utf8");
    expect(spilled).toContain(
      `"path":${JSON.stringify(path)},"bytes":${Buffer.byteLength(saved, "utf8")}`,
    );
    const complete = JSON.parse(saved);
    expect(complete.attribution.injectedFiles).toHaveLength(1000);
    expect(complete).not.toHaveProperty("providerSections");

    const schema = session.getToolDefinition("context_report")?.outputSchema;
    if (!schema) throw new Error("Missing registered context_report outputSchema");
    expect(events).toHaveLength(3);
    for (const event of events) {
      expect(event.isError).toBe(false);
      expect(Value.Check(schema, event.structuredContent)).toBe(true);
      const roundTripped = JSON.parse(JSON.stringify(event.structuredContent));
      expect(roundTripped).toEqual(event.structuredContent);
      expect(Value.Check(schema, roundTripped)).toBe(true);
      expect(event.content).toEqual([
        { type: "text", text: JSON.stringify(event.structuredContent) },
      ]);
    }
    expect(Value.Check(schema, complete)).toBe(true);

    registerContextProvider({
      id: "codemode-failure-fixture",
      label: "Failure fixture",
      getData: () => {
        throw new Error("codemode-failure-fixture");
      },
    });
    const failure = await runScript(`
      try {
        await tools.context_report({ mode: "full" });
        return { rejected: false };
      } catch (error) { return { rejected: true, expected: error.message.includes("codemode-failure-fixture") }; }
    `);
    expect(failure).toContain('"rejected":true,"expected":true');
    expect(events.at(-1)?.isError).toBe(true);
  } finally {
    clearRegisteredContextProviders();
    await offline.dispose();
  }
}, 30_000);
