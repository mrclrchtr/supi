import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it } from "vitest";
import { registerCodemodeDirectTools } from "../../src/codemode-direct-tools.ts";

const PI_RULE = "Pi's own codemode rule.";

const TOOLS = [
  { name: "codemode", exposure: "model-only", reachesTools: () => "all" },
  { name: "read", exposure: "direct" },
  { name: "agent_run", exposure: "model-only" },
  { name: "ask_user", exposure: "model-only" },
  { name: "review_run", exposure: "model-only" },
];

/** Run the hook once per registration for one turn; return the rules of codemode. */
async function codemodeRules(
  selectedTools: string[],
  { hiddenTools = [] as string[], registrations = 1 } = {},
) {
  const pi = createPiMock();
  Object.assign(pi, { getAllTools: () => TOOLS });
  for (let index = 0; index < registrations; index++) registerCodemodeDirectTools(pi as never);
  const toolGuidelines: Record<string, string[]> = { codemode: [PI_RULE] };
  const systemPromptOptions = { selectedTools, hiddenTools, sections: {}, toolGuidelines };
  await pi.emit("before_agent_start", { systemPromptOptions }, { cwd: "/repo" });
  return toolGuidelines.codemode;
}

describe("registerCodemodeDirectTools", () => {
  it("names the declared model-only tools in one codemode rule, once", async () => {
    expect(
      await codemodeRules(["read", "agent_run", "codemode", "ask_user"], { registrations: 2 }),
    ).toEqual([
      PI_RULE,
      "`agent_run` and `ask_user` are not callable from codemode scripts; call them directly.",
    ]);
  });

  it("skips hidden tools and adds nothing without codemode or model-only tools", async () => {
    expect(
      await codemodeRules(["codemode", "review_run", "ask_user"], { hiddenTools: ["ask_user"] }),
    ).toEqual([PI_RULE, "`review_run` is not callable from codemode scripts; call it directly."]);
    expect(await codemodeRules(["read", "agent_run"])).toEqual([PI_RULE]);
    expect(await codemodeRules(["read", "codemode"])).toEqual([PI_RULE]);
  });
});
