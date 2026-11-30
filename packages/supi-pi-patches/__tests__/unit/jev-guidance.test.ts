import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it } from "vitest";
import {
  JEV_GUIDELINE,
  JEV_REFERENCE,
  JEV_SECTION,
  registerJevGuidance,
} from "../../src/jev-guidance.ts";

const PI_RULE = "Pi's own codemode rule.";

/** Start a session and run the hooks once; return the prompt options. */
async function runTurn(options: { selectedTools: string[]; jev: boolean; registrations?: number }) {
  const pi = createPiMock();
  for (let index = 0; index < (options.registrations ?? 1); index++) {
    registerJevGuidance(pi as never);
  }
  const ctx = {
    cwd: "/repo",
    modelRegistry: {
      findOfType: () => (options.jev ? { provider: "openrouter" } : undefined),
      getProviderAuthStatus: () => ({ configured: true }),
    },
  };
  await pi.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
  const systemPromptOptions = {
    selectedTools: options.selectedTools,
    hiddenTools: [],
    sections: {} as Record<string, string>,
    toolGuidelines: { codemode: [PI_RULE] },
  };
  await pi.emit("before_agent_start", { systemPromptOptions }, ctx);
  return systemPromptOptions;
}

describe("registerJevGuidance", () => {
  it("adds the Jev rule after Pi's codemode rule, once, with the reference section", async () => {
    const options = await runTurn({ selectedTools: ["codemode"], jev: true, registrations: 2 });
    expect(options.toolGuidelines.codemode).toEqual([PI_RULE, JEV_GUIDELINE]);
    expect(options.sections).toEqual({ [JEV_SECTION]: JEV_REFERENCE });
  });

  it("leaves the prompt alone without codemode or without Jev credentials", async () => {
    for (const setup of [
      { selectedTools: ["read"], jev: true },
      { selectedTools: ["codemode"], jev: false },
    ]) {
      const options = await runTurn(setup);
      expect(options.toolGuidelines.codemode).toEqual([PI_RULE]);
      expect(options.sections).toEqual({});
    }
  });
});
