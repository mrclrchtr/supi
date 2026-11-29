import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it } from "vitest";
import { FILE_TOOL_RULES, registerFileToolRules } from "../../src/file-tool-rules.ts";

const PI_BASH_RULE = "Use bash for file operations like ls, rg, find";
const BASH_RULES = [FILE_TOOL_RULES.bash, FILE_TOOL_RULES.bashScriptException];

interface Options {
  selectedTools: string[];
  hiddenTools?: string[];
  forceSystemPrompt?: string;
}

/** Run every registered hook once, as Pi does for one run, and return the per-tool rules. */
async function run(options: Options, registrations = 1) {
  const pi = createPiMock();
  for (let index = 0; index < registrations; index++) registerFileToolRules(pi as never);
  const toolGuidelines: Record<string, string[]> = { bash: [PI_BASH_RULE] };
  const systemPromptOptions = { hiddenTools: [], ...options, toolGuidelines };
  for (const handler of pi.handlers.get("before_agent_start") ?? []) {
    await handler({ systemPromptOptions } as never, { cwd: "/repo" } as never);
  }
  return toolGuidelines;
}

describe("registerFileToolRules", () => {
  it("extends the rules of bash and codemode, once per rule", async () => {
    // supi-agent-runtime and the extension can both register the hook in one session.
    expect(await run({ selectedTools: ["read", "bash", "edit", "codemode"] }, 2)).toEqual({
      bash: [PI_BASH_RULE, ...BASH_RULES],
      codemode: [FILE_TOOL_RULES.codemode],
    });
    expect(await run({ selectedTools: ["read", "bash", "edit"] })).toEqual({
      bash: [PI_BASH_RULE, ...BASH_RULES],
    });
  });

  it("names only the file tools that are active and adds nothing without bash or read", async () => {
    expect(await run({ selectedTools: ["read", "bash", "codemode"] })).toEqual({
      bash: [PI_BASH_RULE, FILE_TOOL_RULES.bashViewOnly],
    });
    const unchanged = { bash: [PI_BASH_RULE] };
    expect(await run({ selectedTools: ["read", "edit", "codemode"] })).toEqual(unchanged);
    expect(await run({ selectedTools: ["bash", "edit"] })).toEqual(unchanged);
  });

  it("warns only when a forced prompt hides a rule the model would have seen", async () => {
    resetDebugRegistry();
    configureDebugRegistry({ enabled: true });
    const warnings = () =>
      getDebugEvents({ source: "supi-pi-patches", category: "file-tool-rules" }).events;
    const selectedTools = ["read", "bash", "edit", "codemode"];
    const bashRules = BASH_RULES.join("\n");

    await run({ selectedTools, forceSystemPrompt: `${bashRules}\n${FILE_TOOL_RULES.codemode}` });
    // Pi renders no rules for a hidden tool, so the forced prompt hides nothing.
    await run({ selectedTools, hiddenTools: ["codemode"], forceSystemPrompt: bashRules });
    expect(warnings()).toHaveLength(0);

    await run({ selectedTools, forceSystemPrompt: bashRules });
    expect(warnings()).toEqual([expect.objectContaining({ level: "warning" })]);
    resetDebugRegistry();
  });
});
