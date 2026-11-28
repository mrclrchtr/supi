import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it } from "vitest";
import { FILE_TOOL_RULES, registerFileToolRules } from "../../src/file-tool-rules.ts";

const PI_READ_RULE = "Use read to examine files instead of cat or sed.";

interface Options {
  selectedTools: string[];
  hiddenTools?: string[];
  forceSystemPrompt?: string;
}

/** Run every registered hook once, as Pi does for one run, and return the per-tool rules. */
async function run(options: Options, registrations = 1) {
  const pi = createPiMock();
  for (let index = 0; index < registrations; index++) registerFileToolRules(pi as never);
  const toolGuidelines: Record<string, string[]> = { read: [PI_READ_RULE] };
  const systemPromptOptions = { hiddenTools: [], ...options, toolGuidelines };
  for (const handler of pi.handlers.get("before_agent_start") ?? []) {
    await handler({ systemPromptOptions } as never, { cwd: "/repo" } as never);
  }
  return toolGuidelines;
}

describe("registerFileToolRules", () => {
  it("extends the rules of read and edit while bash is active, once per rule", async () => {
    // supi-agent-runtime and the extension can both register the hook in one session.
    expect(await run({ selectedTools: ["read", "bash", "edit"] }, 2)).toEqual({
      read: [PI_READ_RULE, FILE_TOOL_RULES.read],
      edit: [FILE_TOOL_RULES.edit],
    });
  });

  it("adds a rule only for an active tool and nothing without bash", async () => {
    expect(await run({ selectedTools: ["read", "bash"] })).toEqual({
      read: [PI_READ_RULE, FILE_TOOL_RULES.read],
    });
    expect(await run({ selectedTools: ["read", "edit"] })).toEqual({ read: [PI_READ_RULE] });
  });

  it("warns only when a forced prompt hides a rule the model would have seen", async () => {
    resetDebugRegistry();
    configureDebugRegistry({ enabled: true });
    const warnings = () =>
      getDebugEvents({ source: "supi-pi-patches", category: "file-tool-rules" }).events;
    const selectedTools = ["read", "bash", "edit"];

    await run({ selectedTools, forceSystemPrompt: Object.values(FILE_TOOL_RULES).join("\n") });
    // Pi renders no rules for a hidden tool, so the forced prompt hides nothing.
    await run({ selectedTools, hiddenTools: ["edit"], forceSystemPrompt: FILE_TOOL_RULES.read });
    expect(warnings()).toHaveLength(0);

    await run({ selectedTools, forceSystemPrompt: FILE_TOOL_RULES.read });
    expect(warnings()).toEqual([expect.objectContaining({ level: "warning" })]);
    resetDebugRegistry();
  });
});
