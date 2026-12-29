import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";

const script = fileURLToPath(
  new URL("../../skills/engineering/code-review/scripts/inspect.sh", import.meta.url),
);
const root = mkdtempSync(join(tmpdir(), "review-inspect-"));
const template = join(root, "template");
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  LC_ALL: "C",
};

function repo(cwd = mkdtempSync(join(root, "repo-"))) {
  if (cwd !== template) cpSync(template, cwd, { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const write = (path, body) => writeFileSync(join(cwd, path), body);
  const inspect = (ref = "main", options = {}) =>
    spawnSync("sh", [script, ref], { cwd, env, encoding: "utf8", ...options });
  return { cwd, git, write, inspect };
}

beforeAll(() => {
  mkdirSync(template);
  const { git, write } = repo(template);
  git("init", "-qb", "main");
  git("config", "user.name", "Review test");
  git("config", "user.email", "review@example.invalid");
  write("file", "base\n");
  write(".gitignore", "ignored\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("switch", "-qc", "topic");
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

it("distinguishes committed and local changes from a subdirectory without refreshing the index", () => {
  const { cwd, git, write, inspect } = repo();
  const base = git("rev-parse", "main");
  write("file", "base\nfirst\n");
  git("commit", "-qam", "first change");
  write("file", "base\nsecond\n");
  git("add", "file");
  write("file", "base\nsecond\nthird\n");
  git("config", "diff.relative", "true");
  mkdirSync(join(cwd, "sub"));
  write("sub/new", "new");
  write("ignored", "ignored");
  const index = join(cwd, ".git/index");
  const before = readFileSync(index);
  const result = inspect("main", { cwd: join(cwd, "sub") });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain(
    `Fixed: ${base}\nHEAD: ${git("rev-parse", "HEAD")}\nMerge base: ${base}`,
  );
  expect(result.stdout).toMatch(/Committed: +1 file changed, 1 insertion/);
  expect(result.stdout).toMatch(/Working tree: +1 file changed, 2 insertions/);
  expect(result.stdout).toContain("MM file\n?? sub/new");
  expect(result.stdout).not.toContain("ignored");
  expect(readFileSync(index)).toEqual(before);
});

it("keeps merges and distinguishes patch-equivalent commits from new work", () => {
  const { git, write, inspect } = repo();
  git("branch", "side");
  write("file", "topic\n");
  git("commit", "-qam", "copied");
  git("switch", "-q", "side");
  write("other", "other");
  git("add", "other");
  git("commit", "-qm", "unique");
  git("switch", "-q", "topic");
  git("merge", "-qm", "integrate", "side");
  git("switch", "-q", "main");
  write("file", "topic\n");
  git("commit", "-qam", "landed");
  git("switch", "-q", "topic");
  const result = inspect();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toMatch(/^M \w+ integrate/m);
  expect(result.stdout).toMatch(/^- \w+ copied$/m);
  expect(result.stdout).toMatch(/^\+ \w+ unique$/m);
  expect(result.stdout).not.toContain("landed");
});

it("distinguishes empty changes from untracked-only work even beyond the display limit", () => {
  const { write, inspect } = repo();
  const clean = inspect();
  expect(clean.status, clean.stderr).toBe(0);
  expect(clean.stdout).toContain("Change: empty");
  for (let i = 0; i < 22; i++) write(`new-${i}`, "new");
  const dirty = inspect();
  expect(dirty.status, dirty.stderr).toBe(0);
  expect(dirty.stdout).not.toContain("Change: empty");
  expect(dirty.stdout).toContain("Untracked: 22");
  expect(dirty.stdout).toContain("2 more paths");
  expect(dirty.stdout.match(/^\?\? /gm)).toHaveLength(20);
});

it("rejects bad refs and unrelated histories rather than reporting an empty change", () => {
  const { git, inspect } = repo();
  expect(inspect("--help").status).not.toBe(0);
  git("switch", "-q", "--orphan", "other");
  git("commit", "--allow-empty", "-qm", "unrelated");
  const result = inspect();
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("No common ancestor");
});

it("rechecks HEAD and even undisplayed untracked paths without repeating the report", () => {
  const { cwd, git, write, inspect } = repo();
  for (let i = 0; i < 21; i++) write(`new-${i}`, "new");
  const token = () => inspect().stdout.match(/^Freshness: (\S+)$/m)?.[1];
  const check = (previous) =>
    spawnSync("sh", [script, "main", "--check", previous], { cwd, env, encoding: "utf8" });
  const first = token();
  expect(first).toBeTruthy();
  const same = check(first);
  expect(same.status, same.stderr).toBe(0);
  expect(same.stdout).not.toContain("Committed:");
  write("zzz", "later");
  expect(check(first).status).not.toBe(0);
  const second = token();
  git("commit", "--allow-empty", "-qm", "new tip");
  expect(check(second).status).not.toBe(0);
});

it("does not mistake a failed status probe for a clean checkout", () => {
  const { write, inspect } = repo();
  write(".git/index", "invalid index");
  const result = inspect();
  expect(result.status).not.toBe(0);
  expect(result.stderr).toMatch(/index/);
  expect(result.stdout).not.toContain("Status: clean");
});
