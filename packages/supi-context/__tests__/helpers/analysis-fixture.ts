import type { ContextAnalysis } from "../../src/analysis.ts";
import type { ToolActivationInfo } from "../../src/prompt-attribution.ts";

const DEFAULT_ACTIVATION: ToolActivationInfo = { kind: "default", causes: [] };

/** A complete Context Usage Report analysis for renderer and result tests. */
export function makeAnalysis(overrides?: Partial<ContextAnalysis>): ContextAnalysis {
  return {
    modelName: "Test Model",
    contextWindow: 100_000,
    usedTokens: 50_000,
    usagePercent: 50,
    compactionEnabled: true,
    reserveTokens: 16_384,
    headroomTokens: 33_616,
    pressurePercent: 59.8,
    compacted: false,
    approximationNote: null,
    calibrationFactor: 1.6,
    estimatedTokens: 48_000,
    categories: {
      systemPrompt: 8_000,
      toolDeclarations: 2_000,
      userMessages: 15_000,
      assistantMessages: 18_000,
      toolCalls: 2_000,
      toolResults: 3_000,
      otherMessages: 0,
      unattributed: 2_000,
    },
    promptSections: [
      {
        name: "rules",
        tokens: 1_000,
        source: "pi",
        owner: null,
        parts: [
          {
            name: "review_run",
            tokens: 400,
            source: "npm:@mrclrchtr/supi-review",
            owner: "supi-review",
          },
          { name: "read", tokens: 300, source: "pi", owner: null },
          { name: "(base)", tokens: 300, source: "pi", owner: null },
        ],
      },
      {
        name: "project_context",
        tokens: 5_000,
        source: "pi",
        owner: null,
        parts: [
          { name: "/project/AGENTS.md", tokens: 3_000, source: "pi", owner: null },
          { name: "/project/docs/readme.md", tokens: 2_000, source: "pi", owner: null },
        ],
      },
      {
        name: "jev_classification",
        tokens: 2_000,
        source: "extension",
        owner: "supi-pi-patches",
        parts: [],
      },
    ],
    toolDeclarations: [
      {
        name: "review_run",
        tokens: 900,
        source: "npm:@mrclrchtr/supi-review",
        owner: "supi-review",
        activation: {
          kind: "gated",
          causes: [{ owner: "supi-review", setting: "review.agentToolEnabled", scope: "default" }],
        },
      },
      { name: "read", tokens: 600, source: "pi", owner: null, activation: DEFAULT_ACTIVATION },
      { name: "bash", tokens: 500, source: "pi", owner: null, activation: DEFAULT_ACTIVATION },
    ],
    contextFiles: [
      {
        path: "/project/AGENTS.md",
        tokens: 3_000,
        lines: 120,
        kind: "instruction",
        origin: "project",
      },
      {
        path: "/project/docs/readme.md",
        tokens: 2_000,
        lines: 80,
        kind: "context",
        origin: "project",
      },
    ],
    injectedFiles: [{ file: "packages/foo/CLAUDE.md", turn: 3, tokens: 1_200, lines: 60 }],
    providerSections: [],
    ...overrides,
  };
}
