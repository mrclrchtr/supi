import { describe, expect, it } from "vitest";
import { additionalRows, editAdditional } from "../../src/additional-settings.ts";

function set(slots: unknown, key: string, value: string) {
  return editAdditional(slots, `additionalReviewers.${key}`, { kind: "set", value });
}

describe("additional reviewer settings", () => {
  it("keeps slot numbers stable when disabling and appending, then trims trailing holes", () => {
    const first = { model: "p/a", thinkingLevel: "high", timeoutSeconds: 30 };
    const second = { model: "p/b" };
    const hole = { model: "disabled" };
    const disabled = set([first, second], "1.model", "disabled");
    expect(disabled).toEqual([hole, second]);
    const added = set(disabled, "add", "p/c");
    expect(added).toEqual([hole, second, { model: "p/c" }]);
    const rows = additionalRows(added, "max");
    expect(
      rows.filter((row) => row.subsection === "Additional reviewer 1").map((row) => row.field.key),
    ).toEqual(["additionalReviewers.1.model"]);
    expect(rows.find((row) => row.field.key === "additionalReviewers.3.model")?.editValue).toBe(
      "p/c",
    );
    expect(set(disabled, "2.model", "disabled")).toEqual([]);
    expect(set(disabled, "1.model", "p/d")).toEqual([{ model: "p/d" }, second]);
  });

  it("keeps missing models selectable and distinguishes inherited from explicit thinking", () => {
    const slots = set(undefined, "add", "missing/model");
    const rows = additionalRows(slots, "low");
    expect(rows.find((row) => row.field.key === "additionalReviewers.1.model")).toMatchObject({
      editValue: "missing/model",
      displayValue: expect.stringContaining("unavailable"),
    });
    expect(rows.find((row) => row.field.kind === "enum")).toMatchObject({
      editValue: "inherit",
      displayValue: expect.stringContaining("low"),
    });
    expect(rows.find((row) => row.field.kind === "number")?.editValue).toBe("600");
    const explicit = set(slots, "1.thinkingLevel", "low");
    expect(
      additionalRows(explicit, "max").find((row) => row.field.kind === "enum")?.editValue,
    ).toBe("low");
    expect(set(explicit, "1.thinkingLevel", "inherit")).toEqual([{ model: "missing/model" }]);
  });

  it("validates timeout edits and removes only the requested override on reset", () => {
    const slots = [{ model: "p/a", thinkingLevel: "medium" }];
    for (const invalid of ["0", "3601", "1.5", "60s"]) {
      expect(() => set(slots, "1.timeoutSeconds", invalid)).toThrow(/timeout/i);
    }
    const updated = set(slots, "1.timeoutSeconds", "3600");
    expect(updated).toEqual([{ model: "p/a", thinkingLevel: "medium", timeoutSeconds: 3600 }]);
    expect(
      editAdditional(updated, "additionalReviewers.1.timeoutSeconds", { kind: "unset" }),
    ).toEqual([{ model: "p/a", thinkingLevel: "medium" }]);
  });
});
