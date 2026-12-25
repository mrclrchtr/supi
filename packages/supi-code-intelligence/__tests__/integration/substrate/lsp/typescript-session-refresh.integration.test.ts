import * as fs from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createPiMock, getTool, makeCtx } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it } from "vitest";
import codeIntelligenceExtension from "../../../../src/extension.ts";
import headlessInspectionProfile from "../../../../src/headless.ts";

const nativeTypeScript = dirname(
  createRequire(import.meta.url).resolve("@typescript/native/package.json"),
);

describe.each([
  { profile: "interactive", register: codeIntelligenceExtension },
  { profile: "headless", register: headlessInspectionProfile },
])("$profile TypeScript session", ({ register }) => {
  it.each(["before", "after"])(
    "confirms an unopened file created %s the first directory refresh",
    async (timing) => {
      const cwd = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "typescript-refresh-")));
      const pi = createPiMock();
      const ctx = makeCtx({ cwd });
      try {
        fs.mkdirSync(join(cwd, "node_modules"));
        fs.symlinkSync(nativeTypeScript, join(cwd, "node_modules/typescript"), "dir");
        fs.mkdirSync(join(cwd, "src"));
        fs.writeFileSync(join(cwd, "tsconfig.json"), '{"include":["src/**/*.ts"]}\n');
        fs.writeFileSync(join(cwd, "src/index.ts"), "export const value = 1;\n");

        register(pi);
        await pi.emit("session_start", { reason: "startup" }, ctx);
        const health = getTool(pi, "code_health");
        const refresh = () =>
          health.execute(
            "refresh",
            { scope: "src", refresh: true, include: ["diagnostics"], level: "detailed" },
            undefined,
            undefined,
            ctx,
          );
        if (timing === "after") await refresh();

        const file = "src/new.ts";
        fs.writeFileSync(join(cwd, file), 'export const broken: number = "wrong";\n');
        expect(await refresh()).toMatchObject({
          structuredContent: {
            refresh: {
              attempt: { sourceTracking: { discovered: [file], tracked: [file] } },
            },
            diagnostics: {
              evidence: {
                documents: expect.arrayContaining([
                  expect.objectContaining({ file, status: "confirmed" }),
                ]),
              },
              entries: expect.arrayContaining([expect.objectContaining({ file, errors: 1 })]),
            },
          },
        });
      } finally {
        await pi.emit("session_shutdown", { reason: "quit" }, ctx);
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    },
  );
});
