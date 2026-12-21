#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sanitizeNpmEnv } from "./npm-env.mjs";
import { packStaged } from "./pack-staged.mjs";
import { validatePackageChangelog } from "./package-changelog.mjs";
import { verifyTarball } from "./verify-tarball.mjs";

function parseArgs(argv) {
  const args = {
    publish: false,
    bootstrap: false,
    packageDir: undefined,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--bootstrap") {
      args.bootstrap = true;
      continue;
    }
    if (arg === "--publish") {
      args.publish = true;
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    }
    if (args.packageDir) {
      throw new Error("Only one package directory may be provided");
    }
    args.packageDir = resolve(arg);
  }

  if (!args.packageDir || (args.publish && args.bootstrap)) {
    throw new Error("Usage: node scripts/publish.mjs <package-dir> [--publish | --bootstrap]");
  }

  return args;
}

/**
 * Validate a resolved package directory path:
 * - Must exist
 * - Must contain a package.json
 * - Must not be a system or temporary directory
 */
function validatePackageDir(packageDir) {
  const packageJsonPath = join(packageDir, "package.json");
  if (!existsSync(packageJsonPath)) {
    throw new Error(`No package.json found in ${packageDir}`);
  }
  // Guard against path traversal: reject system directories
  // to prevent operating on unexpected locations.
  if (
    packageDir === "/" ||
    packageDir.startsWith("/etc") ||
    packageDir.startsWith("/tmp") ||
    packageDir.startsWith("/dev")
  ) {
    throw new Error(`Refusing to operate on system directory: ${packageDir}`);
  }
}

/** Keep first publications and automatic releases on the same prerelease tag. */
export function prereleaseTag(version) {
  // npm rejects '+' in dist-tags.
  const [core] = version.split("+");
  return core.includes("-") ? `release-${core}` : undefined;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  validatePackageDir(args.packageDir);
  const release = args.publish || args.bootstrap;
  const manifest = JSON.parse(readFileSync(join(args.packageDir, "package.json"), "utf8"));
  if (release) {
    validatePackageChangelog(args.packageDir, manifest, { release: true });
  }

  // Ensure output dir exists (packStaged requires it)
  const outDir = join(tmpdir(), "supi-publish");
  mkdirSync(outDir, { recursive: true });

  const tarballPath = await packStaged(args.packageDir, { outDir });
  console.log(`Packed: ${tarballPath}`);

  verifyTarball(tarballPath, { release });
  console.log("Verified: OK");

  if (args.publish) {
    execFileSync("npm", ["publish", tarballPath], {
      env: sanitizeNpmEnv(),
      stdio: "inherit",
    });
    console.log("Published.");
  } else if (args.bootstrap) {
    const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
    const prerelease = prereleaseTag(manifest.version);
    const tag = prerelease ? ` --tag ${quote(prerelease)}` : "";
    console.log(`npm publish ${quote(tarballPath)} --access public${tag}`);
  } else {
    console.log(
      "Development package verified; publication additionally checks changelog versions.",
    );
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
