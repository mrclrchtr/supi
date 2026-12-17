import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";
import { createReleaseFixture } from "./helpers/release-fixture.mjs";

const check = fileURLToPath(new URL("../check-changelog-history.mjs", import.meta.url));
const path = "packages/a-app/CHANGELOG.md";
const published = "## [6.2.0]\n\n- Released note.\n";

it("protects tagged notes even when the package skipped the latest release", () => {
  const repo = createReleaseFixture();
  onTestFinished(repo.cleanup);
  const write = (notes) => writeFileSync(join(repo.cwd, path), `# Changelog\n\n${notes}`);
  const run = () => spawnSync(process.execPath, [check], { cwd: repo.cwd, encoding: "utf8" });
  repo.updateJson("packages/a-app/package.json", { pi: { extensions: ["./extension.ts"] } });
  write(published);
  repo.commit();
  repo.git(["-c", "tag.gpgsign=false", "tag", "v6.3.1"]);
  repo.git(["remote", "add", "origin", "."]);

  write("## [6.2.0]\n\n- New note.\n- Released note.\n");
  const modified = run();
  expect(modified.status).toBe(1);
  expect(modified.stderr).toContain(path);
  expect(modified.stderr).toContain("v6.3.1");

  write(`## [6.4.0]\n\n- New note.\n\n${published}`);
  repo.updateJson("package.json", { version: "6.4.0" });
  repo.git(["commit", "-qam", "chore: release 6.4.0"]);
  expect(run().status).toBe(0);

  // A union merge can keep history intact but copy its bullets under the pending heading.
  write(`## [6.4.0]\n\n- New note.\n- Released note.\n\n${published}`);
  repo.commit();
  const copied = run();
  expect(copied.status).toBe(1);
  expect(copied.stderr).toContain("Released note.");
});

it("distinguishes a forthcoming entry from a release whose tag is only on origin", () => {
  const repo = createReleaseFixture();
  onTestFinished(repo.cleanup);
  const write = (note) =>
    writeFileSync(join(repo.cwd, path), `## [6.4.0]\n\n- ${note}\n\n${published}`);
  const run = () => spawnSync(process.execPath, [check], { cwd: repo.cwd, encoding: "utf8" });
  // This package did not yet ship its changelog at 6.3.1.
  write("Draft.");
  repo.commit();
  repo.git(["-c", "tag.gpgsign=false", "tag", "v6.3.1"]);
  repo.updateJson("packages/a-app/package.json", { pi: { extensions: ["./extension.ts"] } });
  write("Final.");
  expect(run().status).toBe(0);

  repo.updateJson("package.json", { version: "6.4.0" });
  repo.git(["commit", "-qam", "chore: release 6.4.0"]);
  repo.git(["clone", "-q", "--bare", ".", ".git/remote.git"]);
  repo.git(["remote", "add", "origin", "./.git/remote.git"]);
  repo.git(["--git-dir=.git/remote.git", "-c", "tag.gpgsign=false", "tag", "v6.4.0"]);
  write("Overwritten.");
  const stale = run();
  expect(stale.status).toBe(1);
  expect(stale.stderr).toContain("git fetch origin --tags");
});
