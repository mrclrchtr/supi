import { describe, expect, it } from "vitest";
import { calibratePrompt } from "../../src/calibration.ts";

describe("calibratePrompt", () => {
  it("keeps calibrated parts summing to their section when rounding has no base part to absorb", () => {
    const parts = ["a", "b", "c"].map((name) => ({ name, tokens: 3, source: "pi", owner: null }));
    const { sections } = calibratePrompt(
      [{ name: "rules", tokens: 9, source: "pi", owner: null, parts }],
      [],
      1.5,
    );

    expect(sections[0].tokens).toBe(14);
    expect(sections[0].parts.reduce((total, part) => total + part.tokens, 0)).toBe(14);
  });
});
