import { createCodemodeExtension, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it } from "vitest";
import {
  CODEMODE_GUIDELINES,
  JEV_GUIDELINE,
  JEV_REFERENCE,
  JEV_SECTION,
  registerCodemodeGuidance,
  UPSTREAM_PROMPT_GUIDELINES,
} from "../../src/codemode-guidance.ts";

const OTHER_RULE = "A rule another patch appended.";

/** Start a session and run the hooks once per turn; return the prompt options of each turn. */
async function runTurns(options: {
  selectedTools: string[];
  codemodeRules?: string[];
  jev?: boolean;
  registrations?: number;
  turns?: number;
}) {
  const pi = createPiMock();
  for (let index = 0; index < (options.registrations ?? 1); index++) {
    registerCodemodeGuidance(pi as never);
  }
  const notices: string[] = [];
  const ctx = {
    cwd: "/repo",
    hasUI: true,
    ui: { notify: (message: string) => notices.push(message) },
    modelRegistry: {
      findOfType: () => (options.jev ? { provider: "openrouter" } : undefined),
      getProviderAuthStatus: () => ({ configured: true }),
    },
  };
  await pi.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
  const turns = [];
  for (let turn = 0; turn < (options.turns ?? 1); turn++) {
    const systemPromptOptions = {
      selectedTools: options.selectedTools,
      hiddenTools: [],
      sections: {} as Record<string, string>,
      toolGuidelines: {
        codemode: [...(options.codemodeRules ?? UPSTREAM_PROMPT_GUIDELINES), OTHER_RULE],
      },
    };
    await pi.emit("before_agent_start", { systemPromptOptions }, ctx);
    turns.push(systemPromptOptions);
  }
  return { turns, notices };
}

describe("registerCodemodeGuidance", () => {
  it("knows the codemode rules of the installed Pi", async () => {
    // Fails after a Pi upgrade that changes the rules: review the override, then the snapshot.
    const pi = createPiMock();
    Object.assign(pi, { getSettings: () => ({}) });
    await createCodemodeExtension()(pi as never);
    expect((pi.tools[0] as ToolDefinition).promptGuidelines).toEqual(UPSTREAM_PROMPT_GUIDELINES);
  });

  it("replaces Pi's rule in place, once, and adds the Jev rule and section while Jev is available", async () => {
    const { turns, notices } = await runTurns({
      selectedTools: ["codemode"],
      jev: true,
      registrations: 2,
    });
    const [options] = turns;
    expect(options?.toolGuidelines.codemode).toEqual([
      ...CODEMODE_GUIDELINES,
      JEV_GUIDELINE,
      OTHER_RULE,
    ]);
    expect(options?.sections).toEqual({ [JEV_SECTION]: JEV_REFERENCE });
    expect(notices).toEqual([]);
  });

  it("leaves the prompt alone without codemode and omits the Jev rule and section without credentials", async () => {
    const without = await runTurns({ selectedTools: ["read"], jev: true });
    expect(without.turns[0]?.toolGuidelines.codemode).toEqual([
      ...UPSTREAM_PROMPT_GUIDELINES,
      OTHER_RULE,
    ]);
    expect(without.turns[0]?.sections).toEqual({});

    const noJev = await runTurns({ selectedTools: ["codemode"], jev: false });
    expect(noJev.turns[0]?.toolGuidelines.codemode).toEqual([...CODEMODE_GUIDELINES, OTHER_RULE]);
    expect(noJev.turns[0]?.sections).toEqual({});
  });

  it("keeps changed Pi rules and warns once per session", async () => {
    const changed = ["A new upstream codemode rule."];
    const { turns, notices } = await runTurns({
      selectedTools: ["codemode"],
      codemodeRules: changed,
      turns: 2,
    });
    expect(turns[1]?.toolGuidelines.codemode).toEqual([
      ...CODEMODE_GUIDELINES,
      ...changed,
      OTHER_RULE,
    ]);
    expect(notices).toHaveLength(1);
  });
});
