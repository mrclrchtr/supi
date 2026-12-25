import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it } from "vitest";
import {
  JEV_HINT,
  JEV_REFERENCE,
  JEV_SECTION,
  registerCodemodeGuidance,
} from "../../src/jev-guidance.ts";

const PI_RULE = "Pi's own codemode rule.";
const PI_SNIPPET = "Run JavaScript that calls other tools";

/** Start a session and run the hooks once; return the prompt options. */
async function runTurn(options: {
  selectedTools: string[];
  jev: boolean;
  registrations?: number;
  forceSystemPrompt?: string;
  hiddenTools?: string[];
}) {
  const pi = createPiMock();
  for (let index = 0; index < (options.registrations ?? 1); index++) {
    registerCodemodeGuidance(pi);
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
    hiddenTools: options.hiddenTools ?? [],
    forceSystemPrompt: options.forceSystemPrompt,
    sections: { codemode: "tools.read, tools.bash" },
    toolGuidelines: { codemode: [PI_RULE] },
    toolSnippets: { codemode: PI_SNIPPET } as Record<string, string>,
  };
  await pi.emit("before_agent_start", { systemPromptOptions }, ctx);
  return systemPromptOptions;
}

const LOOKUP_SNIPPET = `${PI_SNIPPET}. When looking for specific information, locate relevant symbols or headings first. Return only the excerpts needed to answer the question.`;

describe("registerCodemodeGuidance", () => {
  it("appends the Jev hint to codemode's tool line, once, with the reference section", async () => {
    const options = await runTurn({ selectedTools: ["codemode"], jev: true, registrations: 2 });
    expect(options.toolSnippets.codemode).toBe(`${LOOKUP_SNIPPET} ${JEV_HINT}`);
    expect(options.toolGuidelines.codemode).toEqual([PI_RULE]);
    expect(options.sections).toEqual({
      codemode: "tools.read, tools.bash",
      [JEV_SECTION]: JEV_REFERENCE,
    });
  });

  it("warns when a forced prompt omits the reference or a visible hint", async () => {
    resetDebugRegistry();
    configureDebugRegistry({ enabled: true });
    const setup = { selectedTools: ["codemode"], jev: true };
    const warnings = () =>
      getDebugEvents({ source: "supi-pi-patches", category: "jev-guidance", level: "warning" })
        .events;
    try {
      await runTurn({ ...setup, forceSystemPrompt: `${JEV_HINT}\n${JEV_REFERENCE}` });
      await runTurn({ ...setup, forceSystemPrompt: JEV_REFERENCE, hiddenTools: ["codemode"] });
      expect(warnings()).toHaveLength(0);
      await runTurn({ ...setup, forceSystemPrompt: JEV_HINT });
      expect(warnings()).toHaveLength(1);
      await runTurn({ ...setup, forceSystemPrompt: JEV_REFERENCE });
      expect(warnings()).toHaveLength(2);
    } finally {
      resetDebugRegistry();
    }
  });

  it("keeps the lookup hint without Jev and leaves Pi's rule alone", async () => {
    const options = await runTurn({ selectedTools: ["codemode"], jev: false, registrations: 2 });
    expect(options.toolSnippets.codemode).toBe(LOOKUP_SNIPPET);
    expect(options.toolGuidelines.codemode).toEqual([PI_RULE]);
    expect(options.sections).toEqual({ codemode: "tools.read, tools.bash" });
  });

  it("leaves the prompt alone without codemode", async () => {
    const options = await runTurn({ selectedTools: ["read"], jev: true });
    expect(options.toolSnippets.codemode).toBe(PI_SNIPPET);
    expect(options.sections).toEqual({ codemode: "tools.read, tools.bash" });
  });
});
