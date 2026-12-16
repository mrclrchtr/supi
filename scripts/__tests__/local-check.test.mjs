import { appendFileSync, existsSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { vitestCommand, withProgress } from "../local-check.mjs";

const pilot = { SUPI_CAPACITY: "1" };

it("runs both groups together and bypasses Pitchfork by default and in CI", async () => {
  const all = ["node_modules/vitest/vitest.mjs", "run"];
  expect(await vitestCommand("test:all", [], {})).toEqual(all);
  expect(await vitestCommand("test:all", [], { ...pilot, CI: "true" })).toEqual(all);
  const command = await vitestCommand("test:all:ai", [], pilot);
  expect(command.slice(command.indexOf("--") + 1)).toEqual([
    process.execPath,
    ...all,
    "--reporter=agent",
  ]);
});

it.each([
  ["file", ["scripts/__tests__"]],
  ["project", ["--project=unit"]],
  ["short project", ["-p", "servers"]],
  ["name", ["-t", "hello world"]],
  ["watch", ["--watch"]],
  ["tag", ["--tags-filter=fast"]],
  ["failed", ["--lastFailed"]],
  ["changed", ["--changed"]],
  ["shard", ["--shard=1/2"]],
])("bypasses admission for %s selection", async (_, args) => {
  expect(await vitestCommand("test", args, pilot)).toEqual([
    "node_modules/vitest/vitest.mjs",
    "run",
    "--project=!servers",
    ...args,
  ]);
});

it("leaves an inherited progress channel to its owner", async () => {
  const env = { ...pilot, DEVKIT_CAPACITY_PROGRESS_FILE: "/outer/channel" };
  await withProgress(env, (child) => expect(child).toEqual(env));
});

it("relays only complete safe notices before the check ends and cleans up on failure", async () => {
  const lines = [];
  let path;
  await expect(
    withProgress(
      pilot,
      async (env) => {
        path = env.DEVKIT_CAPACITY_PROGRESS_FILE;
        appendFileSync(path, `bad\x1b[0m\n${"a".repeat(501)}\nbad\u2028line\nwaiting\nstart`);
        await vi.waitFor(() => expect(lines).toEqual(["waiting"]));
        appendFileSync(path, "ed\n");
        throw new Error("check failed");
      },
      (line) => lines.push(line),
    ),
  ).rejects.toThrow("check failed");
  expect(lines).toEqual(["waiting", "started"]);
  expect(existsSync(path)).toBe(false);
});

it("reserves once around the full agent run without interpreting reporter arguments", async () => {
  const args = ["--reporter=json", "--outputFile.json", "a $(echo x); b.json"];
  expect(await vitestCommand("test:ai", args, pilot)).toEqual([
    "node_modules/@mrclrchtr/devkit/bin/devkit.mjs",
    "capacity",
    "run",
    "vitest",
    "--",
    process.execPath,
    "node_modules/vitest/vitest.mjs",
    "run",
    "--project=!servers",
    "--reporter=agent",
    ...args,
  ]);
});
