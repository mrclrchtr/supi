import { execFileSync } from "node:child_process";
import {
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

interface UpstreamInventory {
  repository: string;
  /** Upstream commit SHA on `main` that the dependency pins. */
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
const upstreamRoot = dirname(
  createRequire(import.meta.url).resolve("mattpocock-skills/package.json"),
);
const upstreamSkillsRoot = join(upstreamRoot, "skills");
const licensePath = join(upstreamRoot, "LICENSE");
const upstreamLicenseName = "LICENSE.mattpocock";
/**
 * SuPi-owned skills for Pi extension developers. They are published in a separate
 * marketplace group so `supi-skills` stays the end-user set that the installer lists.
 */
const developerSkillNames = new Set(["pi-tui-design"]);

function readInventory(): UpstreamInventory {
  return JSON.parse(readFileSync(inventoryPath, "utf8")) as UpstreamInventory;
}

function groupNames(): string[] {
  return readdirSync(upstreamSkillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));
}

function skillNames(group: string): string[] {
  const directory = join(upstreamSkillsRoot, group);
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(directory, entry.name, "SKILL.md")))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));
}

function discoverGroups(groupNames: string[]): Record<string, string[]> {
  return Object.fromEntries(groupNames.map((group) => [group, skillNames(group)]));
}

function dependencyCommit(): string {
  const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as {
    devDependencies?: Record<string, string>;
  };
  const specifier = manifest.devDependencies?.["mattpocock-skills"];
  const commit = specifier?.split("#")[1];
  if (!commit || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error("mattpocock-skills must pin a full Git commit SHA");
  }
  return commit;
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

/** Replace generated groups with patched skills, preserving directly owned root skills. */
export function syncSkillMirror(): void {
  const inventory = readInventory();
  const groups = discoverGroups(groupNames());
  const includedGroups = includedGroupNames(inventory);
  for (const group of includedGroups) {
    for (const name of patchedSkillNames(group)) {
      if (!groups[group]?.includes(name))
        throw new Error(`Patched upstream skill disappeared: ${group}/${name}`);
    }
  }
  mkdirSync(skillsRoot, { recursive: true });
  mkdirSync(dirname(skillMarketplaceManifestPath), { recursive: true });

  const stagingRoot = mkdtempSync(join(workspaceRoot, ".supi-skills-sync-"));
  try {
    for (const group of includedGroups) {
      const target = join(stagingRoot, group);
      mkdirSync(target, { recursive: true });
      for (const name of patchedSkillNames(group)) {
        const skillTarget = join(target, name);
        cpSync(join(upstreamSkillsRoot, group, name), skillTarget, { recursive: true });
        if (!hasSkillLicense(skillTarget)) {
          cpSync(licensePath, join(skillTarget, upstreamLicenseName));
        }
      }
    }
    for (const group of includedGroups) {
      rmSync(join(skillsRoot, group), { recursive: true, force: true });
      renameSync(join(stagingRoot, group), join(skillsRoot, group));
    }
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
  }

  rmSync(legacySkillPluginManifestPath, { force: true });
  writeFileSync(skillMarketplaceManifestPath, formatSkillMarketplaceManifest(inventory, groups));
  writeFileSync(
    inventoryPath,
    formatInventory({
      repository: inventory.repository,
      commit: dependencyCommit(),
      includedGroups: inventory.includedGroups,
      groups,
    }),
  );
}

function validateGroup(group: string, names: string[]): string[] {
  const source = join(upstreamSkillsRoot, group);
  const target = join(skillsRoot, group);
  if (!existsSync(target)) return [`Missing root skill group: ${group}`];

  const generatedLicenses = new Set(
    names
      .filter((name) => !hasSkillLicense(join(source, name)))
      .map((name) => join(name, upstreamLicenseName)),
  );
  const sourceFiles = names
    .flatMap((name) => relativeFiles(join(source, name)).map((path) => join(name, path)))
    .sort();
  const targetFiles = relativeFiles(target).filter((path) => !generatedLicenses.has(path));
  const errors =
    JSON.stringify(sourceFiles) === JSON.stringify(targetFiles)
      ? []
      : [`File inventory differs for skill group: ${group}`];

  for (const path of sourceFiles) {
    const targetPath = join(target, path);
    if (existsSync(targetPath) && !sameFile(join(source, path), targetPath)) {
      errors.push(`Generated skill group file is stale: ${group}/${path}`);
    }
  }
  for (const name of names) {
    if (hasSkillLicense(join(source, name))) continue;
    const targetLicense = join(target, name, upstreamLicenseName);
    if (!existsSync(targetLicense) || !sameFile(licensePath, targetLicense)) {
      errors.push(`Upstream license is stale for skill: ${group}/${name}`);
    }
  }
  return errors;
}

/** Return drift between the pinned dependency and the committed skills catalog. */
export function validateSkillMirror(): string[] {
  const inventory = readInventory();
  const actualGroups = discoverGroups(groupNames());
  const inventoryErrors =
    JSON.stringify(actualGroups) === JSON.stringify(inventory.groups)
      ? []
      : ["Upstream added or removed stable skills; run skills:sync and review the inventory"];
  const skillErrors = includedGroupNames(inventory).flatMap((group) =>
    validateGroup(group, patchedSkillNames(group)),
  );
  const manifestErrors = validateSkillMarketplaceManifest(inventory, actualGroups);
  return [...inventoryErrors, ...skillErrors, ...manifestErrors];
}
