import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { misplacedToolResults } from "../check-tool-result-placement.mjs";

const script = fileURLToPath(new URL("../check-tool-result-placement.mjs", import.meta.url));
const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

describe("tool result placement", () => {
  it("keeps result modules under src/tool/ in packages that have tools", () => {
    const paths = globSync("packages/*/src/**/*", { cwd: repoRoot });
    expect(paths.length).toBeGreaterThan(0);
    expect(misplacedToolResults(paths)).toEqual([]);
  });

  it("checks existing result modules when a package gains its first tool", () => {
    const misplaced = [
      "packages/review/src/review-tool-result.ts",
      "packages/review/src/toolkit/result.ts",
      "packages/review/src/ui/output.ts",
    ];
    const paths = [
      ...misplaced,
      "packages/review/src/review-session-entry.ts",
      "packages/runtime/src/query-result.ts",
    ];
    expect(misplacedToolResults(paths)).toEqual([]);
    expect(misplacedToolResults([...paths, "packages/review/src/tool/run/result.ts"])).toEqual(
      misplaced,
    );
    expect(misplacedToolResults([...paths, "packages\\review\\src\\tool\\run\\spec.ts"])).toEqual(
      misplaced,
    );
    expect(
      misplacedToolResults([
        "packages/review/src/tool/run/spec.ts",
        "packages\\review\\src\\toolkit\\result.ts",
      ]),
    ).toEqual(["packages\\review\\src\\toolkit\\result.ts"]);
  });

  it("reports a misplaced path from the Git index and CLI arguments", () => {
    const misplaced = "packages/supi-debug/src/result.ts";
    const result = spawnSync(process.execPath, [script, misplaced], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(misplaced);
  });
});
