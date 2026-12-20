import { globSync, readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { piRuntimeTests } from "../pi-runtime-tests.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

function misplaced(file, source) {
  return (
    source.includes("@mrclrchtr/supi-test-utils/session") &&
    /\.(?:runScript\s*\(|callTool\s*\(\s*["']codemode["'])/.test(source) &&
    !piRuntimeTests.some((pattern) => matchesGlob(file, pattern))
  );
}

it("detects an offline script in a test that would use the pre-bundled worker", () => {
  const source = `import {createOfflineSession} from "@mrclrchtr/supi-test-utils/session";
    const offline = await createOfflineSession();
    await offline.runScript("return 1");`;
  expect(misplaced("packages/example/__tests__/integration/bash.test.ts", source)).toBe(true);
});

it("runs offline Codemode scripts with Pi's original worker paths", () => {
  const files = globSync("packages/*/__tests__/**/*.test.ts", { cwd: root });
  expect(files.length).toBeGreaterThan(0);
  const violations = files.filter((file) =>
    misplaced(file, readFileSync(join(root, file), "utf8")),
  );
  expect(violations, "Move these tests to __tests__/integration/*codemode*.test.ts").toEqual([]);
});
