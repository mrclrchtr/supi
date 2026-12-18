import { expect, it } from "vitest";
import { resolveSkillPaths } from "../../src/mise-skills.ts";

const commit = "4cf254eb8ad1036500595515332f8b3030c25cce";
const skill = {
  name: "grilling",
  version: "4cf254eb8ad1",
  tool: "github:mattpocock/skills",
  path: "/patched/grilling",
};

it("selects only the requested patched skill from mise's mixed listing", () => {
  expect(
    resolveSkillPaths([{ ...skill, name: "mise", tool: "mise" }, skill], ["grilling"], commit),
  ).toEqual(new Map([["grilling", skill.path]]));
});

it.each(
  [
    [],
    [skill, skill],
    [{ ...skill, version: "deadbeefdead" }],
    [{ ...skill, tool: "github:other/skills" }],
    [{ ...skill, path: null }],
  ].map((rows) => ({ rows })),
)("rejects missing, ambiguous or stale mise results: $rows", ({ rows }) => {
  expect(() => resolveSkillPaths(rows, ["grilling"], commit)).toThrow(/grilling/);
});
