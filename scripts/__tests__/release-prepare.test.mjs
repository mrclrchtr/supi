import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReleaseFixture } from "./helpers/release-fixture.mjs";

const script = fileURLToPath(new URL("../release-prepare.mjs", import.meta.url));
const gitCliff = fileURLToPath(new URL("../../node_modules/.bin/git-cliff", import.meta.url));

let repo;
// Shared starting point: the tagged Release Commit 6.3.1, with main matching origin/main.
const releasedTemplate = {
  key: "released",
  extend({ cwd, git }) {
    copyFileSync(new URL("../../cliff.toml", import.meta.url), join(cwd, "cliff.toml"));
    const manifestPath = join(cwd, "packages/a-app/package.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    writeFileSync(
      manifestPath,
      `${JSON.stringify({
        ...manifest,
        pi: { extensions: ["./extension.ts"] },
        bundledDependencies: ["@mrclrchtr/test-core"],
      })}\n`,
    );
    writeFileSync(join(cwd, "CHANGELOG.md"), "# Changelog\n\n## 6.3.1\n\n* Previous\n");
    git(["add", "-A"]);
    git(["commit", "-qm", "chore: release 6.3.1"]);
    git(["-c", "tag.gpgsign=false", "tag", "v6.3.1"]);
    git(["remote", "add", "origin", "."]);
    git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
    return git(["rev-parse", "HEAD"]);
  },
};

beforeEach(() => {
  repo = createReleaseFixture({ template: releasedTemplate });
});

/** Preparation requires main to match origin/main, as after a pull. */
function syncOrigin() {
  repo.git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
}
afterEach(() => {
  repo.cleanup();
});

function change(path, subject) {
  writeFileSync(join(repo.cwd, path), `${subject}\n`);
  repo.git(["add", path]);
  repo.git(["commit", "-qm", subject]);
  syncOrigin();
}

function prepare(...args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: repo.cwd,
    env: { ...repo.env, GIT_CLIFF: gitCliff },
    encoding: "utf8",
    timeout: 30_000,
  });
}

const read = (path) => readFileSync(join(repo.cwd, path), "utf8");
const version = (path) => JSON.parse(read(path)).version;

// Each case spawns git-cliff several times (root plus per-package drafts).
describe("release preparation", { timeout: 20_000 }, () => {
  it("bumps lockstep manifests, drafts notes, and leaves committing to the editor", () => {
    change("packages/a-app/feature.txt", "feat(app): add a feature");
    change("packages/z-core/fix.txt", "fix(core): repair a bug");
    change("docs.txt", "docs: unrelated docs");
    const head = repo.git(["rev-parse", "HEAD"]);

    const result = prepare();
    expect(result.status, result.stderr).toBe(0);
    expect(
      ["package.json", "packages/a-app/package.json", "packages/z-core/package.json"].map(version),
    ).toEqual(["6.4.0", "6.4.0", "6.4.0"]);
    expect(version("packages/zz-private/package.json")).toBe("0.0.0");
    const changelog = read("CHANGELOG.md");
    expect(changelog).toMatch(
      /^# Changelog\n\n## \[6\.4\.0\]\(.+\/compare\/v6\.3\.1\.\.\.v6\.4\.0\)/,
    );
    expect(changelog).toContain("* **app:** add a feature");
    expect(changelog).toContain("* **core:** repair a bug");
    expect(changelog).not.toContain("unrelated docs");
    expect(changelog).toContain("## 6.3.1\n\n* Previous");
    // Extension Packages get their own paths; a bundled library names the packages that ship it.
    expect(result.stdout).toContain(
      "### packages/a-app\n\n#### Features\n* **app:** add a feature",
    );
    expect(result.stdout).toContain(
      "### packages/z-core (library, bundled by packages/a-app)\n\n#### Bug Fixes\n* **core:** repair a bug",
    );
    expect(repo.git(["rev-parse", "HEAD"])).toBe(head);
    expect(repo.git(["tag", "--list", "v6.4.0"])).toBe("");
  });

  it("re-prepares an untagged version without losing edited notes", () => {
    change("packages/a-app/feature.txt", "feat(app): add a feature");
    expect(prepare().status).toBe(0);
    const edited = read("CHANGELOG.md").replace("* **app:** add a feature", "Curated summary.");
    writeFileSync(join(repo.cwd, "CHANGELOG.md"), edited);
    repo.git(["commit", "-qam", "chore: release 6.4.0"]);
    syncOrigin();
    change("packages/a-app/fix.txt", "fix(app): repair verification failure");

    const result = prepare();
    expect(result.status, result.stderr).toBe(0);
    expect(read("CHANGELOG.md")).toBe(edited);
    expect(result.stdout).toContain("Re-prepared 6.4.0");
    const [root, packageDrafts] = result.stdout.split("## Package drafts");
    expect(root).toContain("repair verification failure");
    expect(root).not.toContain("add a feature");
    expect(packageDrafts).not.toContain("add a feature");
    expect(packageDrafts).toContain("git log --oneline v6.3.1..HEAD -- packages/");
    expect(packageDrafts).toContain("repair verification failure");
  });

  it("reports a shared change once with its extension and library consumers", () => {
    change("packages/a-app/local.txt", "fix: app only");
    for (const dir of ["a-app", "z-core"]) {
      writeFileSync(join(repo.cwd, "packages", dir, "shared.txt"), "shared");
    }
    repo.git(["add", "-A"]);
    repo.git([
      "commit",
      "-qm",
      "fix!: shared fix",
      "-m",
      "BREAKING CHANGE: migrate both\nkeep this step",
    ]);
    syncOrigin();
    const result = prepare();
    expect(result.status, result.stderr).toBe(0);
    const drafts = result.stdout.split("## Package drafts")[1];
    const [shared, local] = drafts.split("### packages/a-app\n");
    expect(shared).toContain("packages/a-app");
    expect(shared).toContain("packages/z-core (library, bundled by packages/a-app)");
    expect(shared).toContain("migrate both\nkeep this step");
    expect(drafts.match(/shared fix/g)).toHaveLength(1);
    expect(local).toContain("app only");
  });

  it("checks origin only for a locally missing release tag and enforces a pending version", () => {
    const hook = fileURLToPath(new URL("../changelog-headings.mjs", import.meta.url));
    writeFileSync(join(repo.cwd, "message"), "feat!: next change");
    const check = () =>
      spawnSync(process.execPath, [hook, "--edit", "message"], {
        cwd: repo.cwd,
        env: repo.env,
        encoding: "utf8",
        timeout: 10000,
      });
    const stage = (...headings) => {
      writeFileSync(
        join(repo.cwd, "packages/a-app/CHANGELOG.md"),
        headings.map((heading) => `## [${heading}]\n\n- Change\n`).join("\n"),
      );
      repo.git(["add", "packages/a-app/CHANGELOG.md"]);
    };
    stage("7.0.0");
    expect(check().status).toBe(0);
    repo.git(["clone", "-q", "--bare", ".", "remote.git"]);
    repo.git(["remote", "set-url", "origin", "./remote.git"]);
    repo.git(["tag", "-d", "v6.3.1"]);
    expect(check().status).toBe(0);
    repo.git(["--git-dir=remote.git", "tag", "-d", "v6.3.1"]);
    repo.git(["commit", "--allow-empty", "-qm", "docs: recovery", "-m", "chore: release 6.3.1"]);
    stage("6.3.1", "7.0.0");
    const pending = check();
    expect(pending.status).toBe(1);
    expect(pending.stderr).toContain("## [6.3.1]");
    stage("6.3.1");
    expect(check().status).toBe(0);
    stage("7.0.0");
    repo.git(["remote", "set-url", "origin", "./missing.git"]);
    const offline = check();
    expect(offline.status).toBe(1);
    expect(offline.stderr).toContain("Cannot verify v6.3.1 on origin");
    expect(offline.stderr).toContain("origin URL");
  });

  it("drafts no package notes for commits that only edit its changelog", () => {
    change("packages/a-app/CHANGELOG.md", "fix(app): note an earlier fix");
    change("docs.txt", "fix: repair the root");
    const result = prepare();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("No release-relevant package changes in this range.");
  });

  it("stops before editing when published headings lack local tags", () => {
    repo.git(["-c", "tag.gpgsign=false", "tag", "v6.2.0"]);
    repo.git(["clone", "-q", "--bare", ".", ".git/remote.git"]);
    repo.git(["remote", "set-url", "origin", "./.git/remote.git"]);
    repo.git(["tag", "-d", "v6.2.0"]);
    writeFileSync(join(repo.cwd, "packages/a-app/CHANGELOG.md"), "## 6.2.0\n\n- Published\n");
    repo.git(["add", "packages/a-app/CHANGELOG.md"]);
    change("feature.txt", "feat: new feature");
    const result = prepare();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("git fetch origin --tags");
    expect(repo.git(["status", "--porcelain"])).toBe("");
  });

  it("lists untagged package changelog headings for the prepared version", () => {
    writeFileSync(
      join(repo.cwd, "packages/a-app/CHANGELOG.md"),
      "# Changelog\n\n## [7.0.0]\n\n- Major\n\n## 6.4.0\n\n- Target\n\n## [6.3.2]\n\n- Note\n\n## 6.3.1\n\n- Released\n",
    );
    repo.git(["add", "packages/a-app/CHANGELOG.md"]);
    repo.git(["commit", "-qm", "feat(app): add a feature"]);
    syncOrigin();
    const result = prepare();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(
      "Rename these headings to ## [6.4.0], merging with an existing 6.4.0 entry:\n\n- packages/a-app/CHANGELOG.md: 7.0.0, 6.3.2",
    );
  });

  it.each([
    ["an existing tag", ["--version", "6.3.1"], "already exists"],
    ["an older version", ["--version", "6.3.0"], "must be newer"],
    ["a prerelease", ["--version", "7.0.0-rc.1"], "stable versions only"],
  ])("rejects %s without changing files", (_name, args, message) => {
    change("packages/a-app/feature.txt", "feat(app): add a feature");
    const result = prepare(...args);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(message);
    expect(repo.git(["status", "--porcelain"])).toBe("");
  });

  it("reports nothing to release instead of an existing-tag error", () => {
    change("docs.txt", "docs: only docs");
    const result = prepare();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("No release-relevant commits since v6.3.1");
    expect(repo.git(["status", "--porcelain"])).toBe("");
  });

  it("refuses to stack a new version above a pending untagged section", () => {
    change("packages/a-app/feature.txt", "feat(app): add a feature");
    // Seed the pending release directly; the re-preparation test covers the full round trip.
    for (const path of [
      "package.json",
      "packages/a-app/package.json",
      "packages/z-core/package.json",
    ]) {
      repo.updateJson(path, { version: "6.4.0" });
    }
    writeFileSync(
      join(repo.cwd, "CHANGELOG.md"),
      "# Changelog\n\n## [6.4.0](https://example.test/compare/v6.3.1...v6.4.0)\n\n* Pending\n\n## 6.3.1\n\n* Previous\n",
    );
    repo.git(["commit", "-qam", "chore: release 6.4.0"]);
    syncOrigin();
    const result = prepare("--version", "7.0.0");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("rename that heading to 7.0.0");
    expect(repo.git(["status", "--porcelain"])).toBe("");
  });

  it("refuses a dirty working tree or a main that differs from origin/main", () => {
    writeFileSync(join(repo.cwd, "dirty.txt"), "x\n");
    expect(prepare().stderr).toContain("clean");
    repo.git(["add", "dirty.txt"]);
    repo.git(["commit", "-qm", "fix: unpushed"]);
    expect(prepare().stderr).toContain("origin/main");
  });
});
