import { spawnSync } from "node:child_process";
import fs from "node:fs";
import module from "node:module";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { expect, test } from "vitest";
import getExePath from "../../../../node_modules/@typescript/native/lib/getExePath.js";

const script = path.resolve(
  "packages/supi-settings/skills/supi-setup/scripts/typescript-lsp-benchmark.mjs",
);
const manifest = path.resolve("packages/supi-lsp/package.json");

function run(symbol) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "supi-benchmark-"));
  try {
    fs.writeFileSync(path.join(cwd, "tsconfig.json"), '{"compilerOptions":{"types":[]}}');
    const launcher = path.join(cwd, "launch");
    fs.writeFileSync(launcher, '#!/bin/sh\necho "$GOGC" >> profiles\nexec "$NATIVE_TSC" "$@"\n', {
      mode: 0o700,
    });
    fs.writeFileSync(path.join(cwd, "@sample.ts"), 'export const setupExample: number = "wrong";');
    const result = spawnSync(
      process.execPath,
      [script, manifest, launcher, '{"GOGC":"70"}', symbol, "@sample.ts"],
      {
        cwd,
        env: { ...process.env, NATIVE_TSC: getExePath({ fs, module, path, url }), GOGC: "100" },
        encoding: "utf8",
        timeout: 8000,
      },
    );
    return { ...result, profiles: fs.readFileSync(path.join(cwd, "profiles"), "utf8") };
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

test.skipIf(process.platform === "win32")(
  "compares the same typed file and exported symbol in two native servers",
  () => {
    const result = run("setupExample");
    expect(result.status, result.stderr).toBe(0);
    expect(result.profiles).toBe("100\n70\n");
    const report = JSON.parse(result.stdout);
    expect(report.diagnostics).toBe(1);
    expect(report.symbols).toBeGreaterThan(0);
    expect(report.baseline.rssKiB).toBeGreaterThan(0);
    expect(report.candidate.rssKiB).toBeGreaterThan(0);
  },
);

test.skipIf(process.platform === "win32")(
  "rejects a comparison when the expected symbol is absent",
  () => {
    const result = run("missingSymbol");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Expected symbol not found");
    expect(result.stdout).toBe("");
  },
);
