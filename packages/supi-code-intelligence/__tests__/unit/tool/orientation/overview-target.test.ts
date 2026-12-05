import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixedSupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { afterEach, expect, it } from "vitest";
import { collectOverview } from "../../../../src/overview/collect.ts";
import {
  cleanupWorkspaces,
  makeWorkspace,
  write,
  writeJson,
} from "../../analysis/workspace/helpers.ts";

const TARGET = join(import.meta.dirname, "../../../../docs/orientation/target.md");
let home: string | undefined;

afterEach(() => {
  cleanupWorkspaces();
  if (home) rmSync(home, { recursive: true, force: true });
  home = undefined;
});

/** The atlas Overview example from the approved target, without its trailing separator. */
function targetOverview(): string {
  const text = readFileSync(TARGET, "utf8");
  const start = text.indexOf("# Workspace Overview: atlas");
  const end = text.indexOf("# Workspace Orientation: atlas");
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return text.slice(start, end).trim();
}

// target.md is the approved Overview format (ADR 0003). This test keeps it and the renderer
// in step: a deliberate format change updates the example in the same commit (#722).
it("renders the atlas Overview exactly as the approved target example", async () => {
  const root = makeWorkspace("overview-target-");
  home = mkdtempSync(join(tmpdir(), "overview-target-home-"));
  writeJson(root, "package.json", {
    name: "atlas",
    description: "Clients and schemas for a data service.",
    workspaces: ["apps/*", "libs/*"],
  });
  writeJson(root, "apps/client/package.json", {
    name: "@atlas/client",
    description: "Client package for the Atlas data service.",
    dependencies: { "@atlas/protocol": "workspace:*" },
  });
  writeJson(root, "libs/protocol/package.json", {
    name: "@atlas/protocol",
    description: "Request types shared by Atlas clients.",
  });
  write(
    root,
    "services/api/pyproject.toml",
    ["[project]", 'name = "atlas-api"', 'description = "Atlas data service."', ""].join("\n"),
  );
  for (const file of [
    "apps/client/src/client.ts",
    "apps/client/test/client.test.ts",
    "libs/protocol/src/index.ts",
    "services/api/app/main.py",
    "services/api/app/__init__.py",
    "cache/data.txt",
    "README.md",
    "notes.txt",
    ".gitignore",
  ])
    write(root, file, "");
  execFileSync("git", ["init", "--quiet"], { cwd: root });

  const output = await collectOverview(root, fixedSupiProjectTrust(true), home);

  expect(output?.content).toBe(targetOverview());
});
