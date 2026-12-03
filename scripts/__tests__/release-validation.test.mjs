import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReleaseFixture } from "./helpers/release-fixture.mjs";

const script = fileURLToPath(new URL("../release-validation.mjs", import.meta.url));

let repo;
let remote;

beforeEach(() => {
  repo = createReleaseFixture();
  remote = mkdtempSync(join(tmpdir(), "supi-release-remote-"));
  repo.git(["init", "-q", "--bare", remote]);
  repo.git(["remote", "add", "origin", remote]);
  repo.git(["push", "-q", "origin", "HEAD:main"]);
});

afterEach(() => {
  repo.cleanup();
  rmSync(remote, { recursive: true, force: true });
});

/** Commit a change; the release fixture keeps every manifest at the release version. */
function commit(subject) {
  writeFileSync(join(repo.cwd, `${subject.length}.txt`), `${subject}\n`);
  repo.git(["add", "-A"]);
  repo.git(["commit", "-qm", subject]);
  return repo.git(["rev-parse", "HEAD"]);
}

function validateBeforePush(sha) {
  return spawnSync(process.execPath, [script, "--before-push"], {
    cwd: repo.cwd,
    env: { ...repo.env, RELEASE_SHA: sha },
    encoding: "utf8",
    timeout: 10_000,
  });
}

describe("release validation before push", () => {
  it("accepts a Release Commit directly on origin/main", () => {
    const result = validateBeforePush(commit("chore: release 6.3.1"));
    expect(result.status, result.stderr).toBe(0);
  });

  it("rejects a Release Commit when origin/main advanced after preparation", () => {
    const base = repo.git(["rev-parse", "HEAD"]);
    commit("fix(deps): update a dependency");
    repo.git(["push", "-q", "origin", "HEAD:main"]);
    repo.git(["reset", "-q", "--hard", base]);
    const result = validateBeforePush(commit("chore: release 6.3.1"));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("origin/main advanced by 1 commit(s)");
  });

  it("rejects a Release Commit on unpushed local commits", () => {
    commit("fix: local only");
    const result = validateBeforePush(commit("chore: release 6.3.1"));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("local commits that origin/main lacks");
  });
});
