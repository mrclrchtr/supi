import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { walkFiles } from "./file-walk.ts";

const repository = "mattpocock/skills";
const source = `github:${repository}`;

interface SkillRow {
  name: string;
  tool: string;
  version: string;
  path: string | null;
}

/** mise lists built-ins too and abbreviates the pinned SHA to twelve characters. */
export function resolveSkillPaths(
  rows: SkillRow[],
  names: string[],
  commit: string,
): Map<string, string> {
  const paths = new Map<string, string>();
  for (const name of names) {
    const matches = rows.filter((row) => row.name === name);
    const row = matches[0];
    if (
      matches.length !== 1 ||
      !row ||
      row.tool !== source ||
      (row.version !== commit.slice(0, 12) && row.version !== commit) ||
      !row.path ||
      !isAbsolute(row.path)
    ) {
      const found = matches.map(({ tool, version, path }) => ({ tool, version, path }));
      throw new Error(
        `Expected one installed mise skill ${name} from ${source} at ${commit} with an absolute path; found ${JSON.stringify(found)}`,
      );
    }
    paths.set(name, row.path);
  }
  return paths;
}

/** Isolate experimental skills from the workspace tools and the user's global mise config. */
function installSkills(root: string, commit: string, skills: Map<string, string>) {
  const sections = [];
  for (const [name, group] of skills) {
    const directory = join(root, "patches/mattpocock-skills/files/skills", group, name);
    const patches = walkFiles(directory).filter((path) => path.endsWith(".patch"));
    sections.push(`[skills.${JSON.stringify(name)}]
source = "${source}"
path = ${JSON.stringify(`skills/${group}/${name}`)}
ref = "${commit}"
patches = ${JSON.stringify(patches)}\n`);
  }
  const cwd = mkdtempSync(join(tmpdir(), "supi-mise-"));
  try {
    writeFileSync(join(cwd, "mise.toml"), sections.join("\n"));
    const env = {
      ...process.env,
      MISE_EXPERIMENTAL: "1",
      MISE_TRUSTED_CONFIG_PATHS: cwd,
      MISE_GLOBAL_CONFIG_FILE: join(cwd, "global.toml"),
      MISE_CONFIG_DIR: join(cwd, "config"),
      MISE_CEILING_PATHS: tmpdir(),
    };
    execFileSync("mise", ["install"], { cwd, env, stdio: "inherit" });
    const listing = execFileSync("mise", ["skills", "ls", "--json"], {
      cwd,
      env,
      encoding: "utf8",
    });
    return resolveSkillPaths(JSON.parse(listing), [...skills.keys()], commit);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

/** mise fetches individual skills, not the repository license or unselected skill names.
 * Cache the pinned Git object without checking out or executing any upstream files. */
export function loadUpstream(
  root: string,
  inventory: { repository: string; commit: string },
  skills: Map<string, string>,
) {
  const { commit } = inventory;
  if (inventory.repository !== repository || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error(`Expected a full ${repository} commit SHA in upstream.json`);
  }
  const paths = installSkills(root, commit, skills);
  const cache = join(root, "node_modules/.cache/skills.git");
  if (!existsSync(join(cache, "HEAD"))) execFileSync("git", ["init", "--quiet", "--bare", cache]);
  const git = (...args: string[]) =>
    execFileSync("git", ["--git-dir", cache, ...args], { encoding: "utf8" });
  if (!existsSync(join(cache, "refs/pins", commit))) {
    git(
      "fetch",
      "--quiet",
      "--depth=1",
      "--no-tags",
      `https://github.com/${repository}.git`,
      `${commit}:refs/pins/${commit}`,
    );
  }
  const groups: Record<string, string[]> = Object.create(null);
  const entries = git("ls-tree", "-d", "--name-only", "-z", `${commit}:skills`).split("\0");
  for (const path of entries.sort((a, b) => a.localeCompare(b))) {
    if (path) groups[path] = [];
  }
  for (const file of git("ls-tree", "-r", "--name-only", "-z", commit, "skills").split("\0")) {
    const match = /^skills\/([^/]+)\/([^/]+)\/SKILL\.md$/.exec(file);
    if (match) groups[match[1]].push(match[2]);
  }
  for (const names of Object.values(groups)) names.sort((a, b) => a.localeCompare(b));
  return { paths, groups, license: git("show", `${commit}:LICENSE`) };
}
