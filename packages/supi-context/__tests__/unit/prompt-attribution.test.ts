import type { BuildSystemPromptOptions, ToolInfo } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { attributeSystemPrompt } from "../../src/prompt-attribution.ts";

function tool(name: string, source: string): ToolInfo {
  return {
    name,
    description: name,
    parameters: {},
    sourceInfo: { source, path: `/${name}.ts`, scope: "user", origin: "package" },
  } as unknown as ToolInfo;
}

const TOOLS = [
  tool("read", "builtin"),
  tool("bash", "builtin"),
  tool("review_run", "npm:@mrclrchtr/supi-review"),
];

// Sections in the shape Pi's buildSystemPromptSections renders them.
const RULES = [
  "<rules>",
  "- Use bash for file operations like ls, rg, find",
  "- Use read to examine files instead of cat or sed.",
  "- Use review_run for independent reviews.",
  "- Keep answers in German.",
  "- Be concise in your responses",
  "</rules>",
].join("\n");

const TOOLS_SECTION = [
  "<tools>",
  "- read: Read file contents",
  "- bash: Execute bash commands",
  "",
  "Additional tools may be available.",
  "</tools>",
].join("\n");

const SKILLS = [
  "<skills>",
  "The following skills provide specialized instructions for specific tasks.",
  "<available_skills>",
  "  <skill>",
  "    <name>commit</name>",
  "    <description>Create a commit</description>",
  "    <location>/repo/.pi/skills/commit/SKILL.md</location>",
  "  </skill>",
  "</available_skills>",
  "</skills>",
].join("\n");

const PROJECT_CONTEXT = [
  "<project_context>",
  "Project-specific instructions and guidelines:",
  "",
  '<project_instructions path="/repo/CLAUDE.md">',
  "Quote </project_instructions> safely.",
  "Second line.",
  "</project_instructions>",
  "",
  '<project_instructions path="/repo/docs/notes.md">',
  "Notes.",
  "</project_instructions>",
  "</project_context>",
].join("\n");

const OPTIONS: BuildSystemPromptOptions = {
  cwd: "/repo",
  selectedTools: ["read", "bash", "review_run"],
  hiddenTools: [],
  toolGuidelines: {
    read: ["Use read to examine files instead of cat or sed."],
    review_run: ["Use review_run for independent reviews."],
  },
  promptGuidelines: ["Keep answers in German."],
  skills: [
    {
      name: "commit",
      description: "Create a commit",
      filePath: "/repo/.pi/skills/commit/SKILL.md",
      baseDir: "/repo/.pi/skills/commit",
      sourceInfo: {
        source: "local",
        path: "/repo/.pi/skills",
        scope: "project",
        origin: "top-level",
      },
      disableModelInvocation: false,
    },
  ],
};

function systemMessage(sections: Record<string, string | null>, toolsAdded: unknown[] = []) {
  return { role: "system", content: "", sections, toolsAdded, timestamp: 0 };
}

function partNames(section: { parts: Array<{ name: string; source: string }> } | undefined) {
  return section?.parts.map((part) => `${part.name}@${part.source}`);
}

describe("attributeSystemPrompt", () => {
  it("returns undefined before a system message is recorded", () => {
    expect(
      attributeSystemPrompt({
        messages: [{ role: "user" }],
        options: OPTIONS,
        tools: TOOLS,
        midConversationSystemMessages: false,
      }),
    ).toBeUndefined();
  });

  it("attributes Pi sections, tool rules, snippets, skills, and files to their sources", () => {
    const result = attributeSystemPrompt({
      messages: [
        systemMessage({
          preamble: "You are a coding assistant.",
          tools: TOOLS_SECTION,
          rules: RULES,
          project_context: PROJECT_CONTEXT,
          skills: SKILLS,
          jev_classification: "<jev_classification>\nUse Jev.\n</jev_classification>",
        }),
      ],
      options: OPTIONS,
      tools: TOOLS,
      midConversationSystemMessages: false,
    });
    const section = (name: string) => result?.sections.find((item) => item.name === name);

    expect(section("preamble")?.source).toBe("pi");
    expect(section("jev_classification")?.source).toBe("extension");
    expect(partNames(section("rules"))).toEqual(
      expect.arrayContaining([
        "read@pi",
        "review_run@npm:@mrclrchtr/supi-review",
        "(custom rules)@extension",
        "(base)@pi",
      ]),
    );
    expect(partNames(section("tools"))).toEqual(
      expect.arrayContaining(["read@pi", "bash@pi", "(base)@pi"]),
    );
    expect(partNames(section("skills"))).toEqual(
      expect.arrayContaining(["commit@local", "(base)@pi"]),
    );
    expect(result?.contextFiles).toEqual([
      expect.objectContaining({ path: "/repo/CLAUDE.md", kind: "instruction", lines: 2 }),
      expect.objectContaining({ path: "/repo/docs/notes.md", kind: "context", lines: 1 }),
    ]);
    for (const item of result?.sections ?? []) {
      const parts = item.parts.reduce((total, part) => total + part.tokens, 0);
      if (item.parts.length > 0) expect(parts).toBe(item.tokens);
    }
  });

  it("reports declared owners and why each declared tool is active", () => {
    const reviewSetting = {
      owner: "supi-review",
      setting: "review.agentToolEnabled",
      scope: "project" as const,
    };
    const result = attributeSystemPrompt({
      messages: [
        systemMessage(
          {
            preamble: "You are a coding assistant.",
            shell: "<shell>\nsed\n</shell>",
            rules: RULES,
            tools: TOOLS_SECTION.replace(
              "- bash:",
              "- review_run: Run independent reviews\n- bash:",
            ),
            skills: SKILLS,
          },
          [
            { name: "read", description: "read", parameters: {} },
            { name: "bash", description: "bash", parameters: {} },
            { name: "review_run", description: "review", parameters: {} },
          ],
        ),
      ],
      options: OPTIONS,
      tools: TOOLS,
      midConversationSystemMessages: false,
      provenance: {
        sectionOwner: (name) => (name === "shell" ? "supi-pi-patches" : undefined),
        toolOwner: (name) => (name === "review_run" ? "supi-review" : undefined),
        toolActivation: (name) => {
          if (name === "review_run") return { active: true, causes: [reviewSetting] };
          if (name === "bash") return { active: false, causes: [reviewSetting] };
          return undefined;
        },
      },
    });
    const section = (name: string) => result?.sections.find((item) => item.name === name);
    const declaration = (name: string) =>
      result?.toolDeclarations.find((item) => item.name === name);

    expect(section("shell")).toMatchObject({ source: "extension", owner: "supi-pi-patches" });
    expect(section("preamble")).toMatchObject({ source: "pi", owner: null });
    const part = (sectionName: string, name: string) =>
      section(sectionName)?.parts.find((item) => item.name === name);
    for (const sectionName of ["rules", "tools"]) {
      expect(part(sectionName, "review_run")).toMatchObject({
        source: "npm:@mrclrchtr/supi-review",
        owner: "supi-review",
      });
      expect(part(sectionName, "read")).toMatchObject({ source: "pi", owner: null });
      expect(part(sectionName, "(base)")?.owner).toBeNull();
    }
    expect(part("rules", "(custom rules)")?.owner).toBeNull();
    expect(part("skills", "commit")?.owner).toBeNull();
    expect(declaration("review_run")).toMatchObject({
      owner: "supi-review",
      activation: { kind: "gated", causes: [reviewSetting] },
    });
    expect(declaration("read")).toMatchObject({
      owner: null,
      activation: { kind: "default", causes: [] },
    });
    expect(declaration("bash")?.activation).toEqual({ kind: "external", causes: [reviewSetting] });
  });

  it("does not attribute rules of tools whose declarations are hidden", () => {
    const result = attributeSystemPrompt({
      messages: [systemMessage({ rules: RULES })],
      options: { ...OPTIONS, hiddenTools: ["review_run"] },
      tools: TOOLS,
      midConversationSystemMessages: false,
    });

    expect(partNames(result?.sections[0])).not.toContain("review_run@npm:@mrclrchtr/supi-review");
  });

  it("replays section patches and counts superseded system messages only when sent in place", () => {
    const messages = [
      systemMessage({ preamble: "A".repeat(400), shell: "<shell>\nzsh\n</shell>" }),
      { role: "user" },
      systemMessage({ shell: null, preamble: "B".repeat(40) }),
    ];
    const input = { messages, options: OPTIONS, tools: TOOLS };

    const collapsed = attributeSystemPrompt({ ...input, midConversationSystemMessages: false });
    const inPlace = attributeSystemPrompt({ ...input, midConversationSystemMessages: true });

    expect(collapsed?.sections.map((section) => section.name)).toEqual(["preamble"]);
    expect(collapsed?.sections[0].tokens).toBe(10);
    const earlier = inPlace?.sections.find(
      (section) => section.name === "(earlier system messages)",
    );
    expect(earlier?.tokens).toBeGreaterThanOrEqual(100);
  });
});
