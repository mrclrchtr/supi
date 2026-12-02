import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");

function newer(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return false;
}

// All packages share one release version, so notes prepared for the next release must share
// one heading. A heading renamed in some changelogs (for example 17.1.0 → 18.0.0 after a
// breaking change) but not in others would ship notes under a version that never exists.
it("prepares unreleased package changelog notes under one shared version", () => {
  const released = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
  const unreleased = {};
  for (const name of readdirSync(join(ROOT, "packages"))) {
    const path = join(ROOT, "packages", name, "CHANGELOG.md");
    if (!existsSync(path)) continue;
    const top = /^## \[?(\d+\.\d+\.\d+)\]?$/m.exec(readFileSync(path, "utf8"))?.[1];
    if (top && newer(top, released)) unreleased[name] = top;
  }

  expect(new Set(Object.values(unreleased)).size, JSON.stringify(unreleased, null, 2)).toBeLessThan(
    2,
  );
});
