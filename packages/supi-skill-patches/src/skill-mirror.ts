import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { walkFiles } from "./file-walk.ts";
import { loadUpstream } from "./mise-skills.ts";

interface UpstreamInventory {
  repository: string;
  /** Upstream commit SHA on `main` pinned by Renovate. */
  commit: string;
  includedGroups: Record<string, true>;
  groups: Record<string, string[]>;
}

interface SkillMarketplacePlugin {
  name: string;
  source: string;
  description: string;
  skills: string[];
}

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workspaceRoot = resolve(packageRoot, "../..");
const skillsRoot = join(workspaceRoot, "skills");
const skillMarketplaceManifestPath = join(workspaceRoot, ".claude-plugin/marketplace.json");
const legacySkillPluginManifestPath = join(workspaceRoot, ".claude-plugin/plugin.json");
const inventoryPath = join(packageRoot, "upstream.json");
const upstreamLicenseName = "LICENSE.mattpocock";
/**
 * SuPi-owned skills for Pi extension developers. They are published in a separate
 * marketplace group so `supi-skills` stays the end-user set that the installer lists.
 */
const developerSkillNames = new Set(["pi-tui-design"]);

function readInventory(): UpstreamInventory {
  return JSON.parse(readFileSync(inventoryPath, "utf8")) as UpstreamInventory;
}

function relativeFiles(directory: string): string[] {
  return walkFiles(directory).map((path) => relative(directory, path));
}

function hasSkillLicense(directory: string): boolean {
  return readdirSync(directory, { withFileTypes: true }).some(
    (entry) => entry.isFile() && /^LICENSE(?:\..+)?$/u.test(entry.name),
  );
}

function hasNamedFile(directory: string, name: string): boolean {
  try {
    return statSync(join(directory, name)).isFile();
  } catch {
    return false;
  }
}

/** Treat missing, unreadable, and non-file paths as drift instead of aborting validation. */
function sameFile(left: string, right: string): boolean {
  try {
    if (!statSync(left).isFile() || !statSync(right).isFile()) return false;
    return readFileSync(left).equals(readFileSync(right));
  } catch {
    return false;
  }
}

function includedGroupNames(inventory: UpstreamInventory): string[] {
  return Object.keys(inventory.includedGroups).sort((left, right) => left.localeCompare(right));
}

function formatInventory(inventory: UpstreamInventory): string {
  return `${JSON.stringify(inventory, null, 2)}\n`;
}

/** Only skills with per-file patches belong in the upstream mirror. */
function patchedSkillNames(group: string): string[] {
  const fragments = join(packageRoot, "patches/mattpocock-skills/files/skills", group);
  if (!existsSync(fragments)) return [];
  return readdirSync(fragments, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        walkFiles(join(fragments, entry.name)).some((path) => path.endsWith(".patch")),
    )
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));
}

function ownedSkillPaths(): string[] {
  return readdirSync(skillsRoot, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && hasNamedFile(join(skillsRoot, entry.name), "SKILL.md"),
    )
    .map((entry) => `./skills/${entry.name}`)
    .sort((left, right) => left.localeCompare(right));
}

function publicSkillPaths(
  inventory: UpstreamInventory,
  groups: Record<string, string[]>,
): string[] {
  return includedGroupNames(inventory).flatMap((group) =>
    patchedSkillNames(group)
      .filter((name) => groups[group]?.includes(name))
      .map((name) => `./skills/${group}/${name}`),
  );
}

function formatSkillMarketplaceManifest(
  inventory: UpstreamInventory,
  groups: Record<string, string[]>,
): string {
  const mattpocockSkills = publicSkillPaths(inventory, groups);
  const ownedSkills = ownedSkillPaths();
  const isDeveloperSkill = (path: string) => developerSkillNames.has(basename(path));
  const supiSkills = ownedSkills.filter((path) => !isDeveloperSkill(path));
  const developerSkills = ownedSkills.filter(isDeveloperSkill);
  const plugins: SkillMarketplacePlugin[] = [];
  if (mattpocockSkills.length > 0) {
    plugins.push({
      name: "mattpocock-skills",
      source: "./",
      description: "Skills adapted from Matt Pocock's public collection.",
      skills: mattpocockSkills,
    });
  }
  if (supiSkills.length > 0) {
    plugins.push({
      name: "supi-skills",
      source: "./",
      description: "SuPi-owned public agent skills.",
      skills: supiSkills,
    });
  }
  if (developerSkills.length > 0) {
    plugins.push({
      name: "supi-dev-skills",
      source: "./",
      description: "SuPi-owned skills for Pi extension developers.",
      skills: developerSkills,
    });
  }

  const manifest = JSON.stringify(
    {
      name: "supi",
      owner: {
        name: "SuPi",
        url: "https://github.com/mrclrchtr/supi",
      },
      description: "SuPi's public agent skills.",
      plugins,
    },
    null,
    2,
  );
  return formatWithBiome(`${manifest}\n`, skillMarketplaceManifestPath);
}

/** Format generated JSON with the workspace Biome config so `biome ci` and drift checks agree. */
function formatWithBiome(content: string, filePath: string): string {
  return execFileSync(
    process.execPath,
    [
      createRequire(join(workspaceRoot, "package.json")).resolve("@biomejs/biome/bin/biome"),
      "format",
      `--stdin-file-path=${relative(workspaceRoot, filePath)}`,
    ],
    { cwd: workspaceRoot, input: content, encoding: "utf8" },
  );
}

function validateSkillMarketplaceManifest(
  inventory: UpstreamInventory,
  groups: Record<string, string[]>,
): string[] {
  try {
    if (existsSync(legacySkillPluginManifestPath)) {
      return [
        "Legacy skills plugin manifest found; run `pnpm skills:sync` to remove .claude-plugin/plugin.json",
      ];
    }
    if (
      readFileSync(skillMarketplaceManifestPath, "utf8") ===
      formatSkillMarketplaceManifest(inventory, groups)
    ) {
      return [];
    }
  } catch {
    // Treat a missing or unreadable manifest as drift.
  }
  return ["Generated skills marketplace manifest is stale: .claude-plugin/marketplace.json"];
}

function copySkills(
  stagingRoot: string,
  skills: Map<string, string>,
  upstream: ReturnType<typeof loadUpstream>,
) {
  const { paths, groups, license } = upstream;
  for (const [name, group] of skills) {
    const source = paths.get(name);
    if (!source || !groups[group].includes(name) || !hasNamedFile(source, "SKILL.md"))
      throw new Error(`Missing upstream skill: ${group}/${name}`);
    const target = join(stagingRoot, group, name);
    // mise's cache is read-only. Publish ordinary writable copies, never cache links.
    for (const path of relativeFiles(source)) {
      const file = join(target, path);
      mkdirSync(dirname(file), { recursive: true });
      cpSync(join(source, path), file);
      chmodSync(file, statSync(file).mode | 0o200);
    }
    if (!hasSkillLicense(target)) writeFileSync(join(target, upstreamLicenseName), license);
  }
}

function checkStaged(
  stagingRoot: string,
  inventory: UpstreamInventory,
  groups: UpstreamInventory["groups"],
) {
  const includedGroups = includedGroupNames(inventory);
  const errors = validateSkillMarketplaceManifest(inventory, groups);
  if (JSON.stringify(groups) !== JSON.stringify(inventory.groups))
    errors.push("Upstream added or removed skills; run skills:sync and review the inventory");
  for (const group of includedGroups) {
    const source = join(stagingRoot, group);
    const target = join(skillsRoot, group);
    const files = relativeFiles(source);
    if (!existsSync(target) || JSON.stringify(files) !== JSON.stringify(relativeFiles(target)))
      errors.push(`File inventory differs for skill group: ${group}`);
    for (const path of files) {
      if (!sameFile(join(source, path), join(target, path)))
        errors.push(`Generated skill group file is stale: ${group}/${path}`);
    }
  }
  return errors;
}

/** Stage the same files for sync and check, before touching any committed group. */
function stageMirror(apply: boolean): string[] {
  const inventory = readInventory();
  const includedGroups = includedGroupNames(inventory);
  const skills = new Map<string, string>();
  for (const group of includedGroups) {
    if (!/^[a-z0-9-]+$/.test(group)) throw new Error(`Invalid group: ${group}`);
    for (const name of patchedSkillNames(group)) {
      if (skills.has(name)) throw new Error(`Duplicate mise skill: ${name}`);
      skills.set(name, group);
    }
  }
  const upstream = loadUpstream(packageRoot, inventory, skills);
  const { groups } = upstream;
  const stagingRoot = mkdtempSync(join(workspaceRoot, ".supi-skills-sync-"));
  try {
    for (const group of includedGroups) {
      if (!Object.hasOwn(groups, group)) throw new Error(`Missing upstream group: ${group}`);
      mkdirSync(join(stagingRoot, group));
    }
    copySkills(stagingRoot, skills, upstream);
    if (!apply) return checkStaged(stagingRoot, inventory, groups);
    const manifest = formatSkillMarketplaceManifest(inventory, groups);
    mkdirSync(dirname(skillMarketplaceManifestPath), { recursive: true });
    for (const group of includedGroups) {
      rmSync(join(skillsRoot, group), { recursive: true, force: true });
      renameSync(join(stagingRoot, group), join(skillsRoot, group));
    }
    rmSync(legacySkillPluginManifestPath, { force: true });
    writeFileSync(skillMarketplaceManifestPath, manifest);
    writeFileSync(inventoryPath, formatInventory({ ...inventory, groups }));
    return [];
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
  }
}

/** Replace generated groups with patched skills, preserving directly owned root skills. */
export function syncSkillMirror(): void {
  stageMirror(true);
}

/** Return drift between the pinned upstream and the committed skills catalog. */
export function validateSkillMirror(): string[] {
  return stageMirror(false);
}
