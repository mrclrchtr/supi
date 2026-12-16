import { describe, expect, it } from "vitest";
import { reviewChildSpecs, toolDirectories } from "./helpers/tool-audit.mjs";

async function collectPromptSurfaces() {
  const surfaces = [];
  const add = (name, surface) =>
    surfaces.push({
      name,
      description: surface.description ?? surface.toolDescription,
      promptSnippet: surface.promptSnippet,
      promptGuidelines: surface.promptGuidelines,
    });

  for (const { name, path } of toolDirectories) {
    const guidance = await import(`${path}/guidance.ts`);
    add(name, guidance.ASK_USER_PROMPT_SURFACE_DEFAULTS ?? guidance);
  }
  for (const spec of await reviewChildSpecs()) add(spec.name, spec);

  return surfaces;
}

describe("SuPi tool prompt surfaces", () => {
  it("keeps prompt snippets as short capability phrases without the tool name", {
    timeout: 10_000,
  }, async () => {
    const surfaces = await collectPromptSurfaces();

    for (const { name, promptSnippet } of surfaces) {
      if (promptSnippet === undefined) continue;
      expect(typeof promptSnippet, `${name} promptSnippet`).toBe("string");
      expect(promptSnippet.length, `${name} promptSnippet`).toBeLessThanOrEqual(80);
      expect(promptSnippet, `${name} promptSnippet`).not.toContain("\n");
      expect(promptSnippet.toLocaleLowerCase(), `${name} promptSnippet`).not.toContain(
        name.toLocaleLowerCase(),
      );
    }
  });

  it("omits standard output-limit notices from tool descriptions", {
    timeout: 10_000,
  }, async () => {
    const surfaces = await collectPromptSurfaces();

    for (const { name, description } of surfaces) {
      expect(description, `${name} description`).toBeTypeOf("string");
      expect(description, `${name} description`).not.toMatch(
        /2,000 lines|50(?:\.0)?\s*KB|51,200 bytes|standard tool-output limit/iu,
      );
    }
  });

  it("names the owning tool in every prompt guideline", { timeout: 10_000 }, async () => {
    const surfaces = await collectPromptSurfaces();

    for (const { name, promptGuidelines = [] } of surfaces) {
      for (const guideline of promptGuidelines) {
        expect(guideline, `${name} guideline`).toContain(name);
      }
    }
  });
});
