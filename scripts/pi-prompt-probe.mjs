#!/usr/bin/env node
/**
 * Run a live prompt against a temporary copy of a trusted synthetic fixture.
 * Example: node scripts/pi-prompt-probe.mjs packages/supi-agent/profiles/general/SYSTEM.md \
 *   .scratch/dashboard provider/model 'Rename the dashboard label from Visits to Views.'
 * Uses local Pi credentials and may incur charges. The temporary directory is not a sandbox.
 * Never use private data. Inspect the reply and diff manually; changes are not failures.
 */
import { spawnSync } from "node:child_process";
import { cpSync, lstatSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [prompt, fixture, model, task] = process.argv.slice(2);
if (process.argv.length !== 6 || !prompt || !fixture || !model || !task?.trim()) {
  console.error(
    "Usage: node scripts/pi-prompt-probe.mjs SYSTEM.md fixture-dir provider/model 'task'",
  );
  process.exit(2);
}
if (!statSync(prompt).isFile() || !statSync(fixture).isDirectory()) {
  throw new Error("Expected a prompt file and a fixture directory.");
}

const cli = fileURLToPath(
  new URL("../node_modules/@earendil-works/pi-coding-agent/dist/cli.js", import.meta.url),
);
const temp = mkdtempSync(join(tmpdir(), "supi-prompt-"));
try {
  const copy = join(temp, "fixture");
  cpSync(fixture, copy, {
    recursive: true,
    filter(path) {
      const entry = lstatSync(path);
      if (basename(path) === ".git" || !(entry.isFile() || entry.isDirectory())) {
        throw new Error(
          "Use a synthetic fixture with only regular files and directories, without .git.",
        );
      }
      return true;
    },
  });
  const run = spawnSync(
    process.execPath,
    [
      cli,
      "--print",
      "--no-session",
      "--no-extensions",
      "--no-skills",
      "--no-context-files",
      "--no-prompt-templates",
      "--no-mcp",
      "--tools",
      "read,grep,ls,find,edit,write",
      "--system-prompt",
      resolve(prompt),
      "--model",
      model,
      task,
    ],
    { cwd: copy, stdio: "inherit" },
  );
  if (run.error) throw run.error;
  const diff = spawnSync(
    "git",
    ["diff", "--no-index", "--no-ext-diff", "--no-textconv", "--", resolve(fixture), copy],
    { cwd: temp, stdio: "inherit" },
  );
  if (diff.error) throw diff.error;
  if (diff.status === 0) console.log("No file changes.");
  if (run.status !== 0 || (diff.status !== 0 && diff.status !== 1)) process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
