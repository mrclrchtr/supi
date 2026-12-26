import { describe, expect, it } from "vitest";
import { retainLinked, savedSession } from "../../src/comparison/saved-session.ts";

const entry = (id: string, parentId: string | null = null) => ({ id, parentId });
const ids = (entries: readonly unknown[]) => entries.map((item) => (item as { id: string }).id);

describe("savedSession", () => {
  const forked = [
    entry("root"),
    entry("left", "root"),
    entry("right", "root"),
    entry("left-tip", "left"),
    entry("right-tip", "right"),
  ];

  it("keeps sibling branches apart", () => {
    const session = savedSession(forked);
    expect(ids(session.before(4).entries())).toEqual(["root", "right"]);
    expect(session.before(4).has(1)).toBe(false);
    expect(session.before(4).has(4)).toBe(false);
    expect(session.branches().map((branch) => ids(branch.entries()))).toEqual([
      ["root", "left", "left-tip"],
      ["root", "right", "right-tip"],
    ]);
  });

  it("reads entries without parent links as one branch in saved order", () => {
    const session = savedSession([entry("a"), entry("b"), entry("c")]);
    expect(ids(session.before(2).entries())).toEqual(["a", "b"]);
    expect(session.branches().map((branch) => ids(branch.entries()))).toEqual([["a", "b", "c"]]);
    expect(savedSession([]).branches()).toEqual([]);
  });

  it("stops at links that loop or point to unsaved entries", () => {
    const session = savedSession([entry("a", "b"), entry("b", "a"), entry("c", "gone"), null]);
    expect(ids(session.before(0).entries())).toEqual(["b"]);
    expect(session.before(2).entries()).toEqual([]);
  });

  it("keeps entries with only unresolved parents separate", () => {
    const session = savedSession([entry("a", "missing"), entry("b", "missing")]);
    expect(session.before(1).entries()).toEqual([]);
  });

  it("retains selected entries with the ancestors that link them", () => {
    const retained = (id: string) => ids(retainLinked(forked, (item) => item.id === id));
    expect(retained("left-tip")).toEqual(["root", "left", "left-tip"]);
    expect(retained("missing")).toEqual([]);
  });
});
