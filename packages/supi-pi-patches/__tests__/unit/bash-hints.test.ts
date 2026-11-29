import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it, vi } from "vitest";

vi.mock("@earendil-works/pi-coding-agent", () => ({
  createLocalBashOperations: () => ({
    exec: async () => ({ exitCode: 127 }),
  }),
}));

import { BASH_HINTS } from "../../src/bash-hints.ts";
import { FILE_TOOL_RULES } from "../../src/file-tool-rules.ts";
import { registerPiPatches } from "../../src/pi-patches.ts";

const PI_BASH_RULE = "Use bash for file operations like ls, rg, find";

/** Run every hook of the package once, as Pi does for one run, and return the rules of bash. */
async function bashRules(selectedTools: string[], registrations = 1) {
  const pi = createPiMock();
  Object.assign(pi, { getSettings: () => ({}) });
  for (let index = 0; index < registrations; index++) registerPiPatches(pi as never);
  const toolGuidelines: Record<string, string[]> = { bash: [PI_BASH_RULE] };
  const systemPromptOptions = { selectedTools, hiddenTools: [], sections: {}, toolGuidelines };
  for (const handler of pi.handlers.get("before_agent_start") ?? []) {
    await handler({ systemPromptOptions } as never, { cwd: "/repo" } as never);
  }
  return toolGuidelines.bash;
}

describe("registerPiPatches", () => {
  it("puts the bash hints after the file tool rules, once each", async () => {
    // supi-agent-runtime and the extension can both register the hooks in one session.
    expect(await bashRules(["read", "bash", "edit"], 2)).toEqual([
      PI_BASH_RULE,
      FILE_TOOL_RULES.bash,
      FILE_TOOL_RULES.bashScriptException,
      ...BASH_HINTS,
    ]);
  });

  it("adds the hints for bash alone and nothing without bash", async () => {
    expect(await bashRules(["bash"])).toEqual([PI_BASH_RULE, ...BASH_HINTS]);
    expect(await bashRules(["read", "edit"])).toEqual([PI_BASH_RULE]);
  });
});
