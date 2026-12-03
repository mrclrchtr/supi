#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { packStaged } from "./pack-staged.mjs";
import { validateReleaseCheckout } from "./release-validation.mjs";
import { verifyTarball } from "./verify-tarball.mjs";

// Validate the complete release before any registry check, pack, or publish.
const pkgMap = validateReleaseCheckout();

// Build reverse-dependency graph and in-degree map.
const graph = new Map();
const inDegree = new Map();

for (const path of pkgMap.keys()) {
  graph.set(path, []);
  inDegree.set(path, 0);
}

for (const [path, pkg] of pkgMap) {
  const deps = {
    ...pkg.dependencies,
    ...pkg.peerDependencies,
    ...pkg.optionalDependencies,
  };
  for (const [depName, depSpec] of Object.entries(deps)) {
    if (!depSpec.startsWith("workspace:")) continue;
    for (const [otherPath, otherPkg] of pkgMap) {
      if (otherPkg.name === depName) {
        inDegree.set(path, inDegree.get(path) + 1);
        graph.get(otherPath).push(path);
        break;
      }
    }
  }
}

// Kahn's algorithm.
const queue = [];
for (const [path, degree] of inDegree) {
  if (degree === 0) queue.push(path);
}

const sorted = [];
while (queue.length > 0) {
  const path = queue.shift();
  sorted.push(path);
  for (const dependent of graph.get(path)) {
    inDegree.set(dependent, inDegree.get(dependent) - 1);
    if (inDegree.get(dependent) === 0) {
      queue.push(dependent);
    }
  }
}

if (sorted.length !== pkgMap.size) {
  console.error("Cycle detected in workspace dependencies among released packages.");
  process.exit(1);
}

const tarballDir = mkdtempSync(join(tmpdir(), "supi-publish-"));

/** Let npm resolve SemVer ranges; only E404 means no matching published version. */
function registryVersions(spec) {
  let output;
  try {
    output = execFileSync("npm", ["view", spec, "version", "--json"], {
      encoding: "utf8",
      stdio: "pipe",
    });
  } catch (error) {
    let code;
    try {
      code = JSON.parse(error.stdout).error?.code;
    } catch {
      // Network/authentication/invalid responses must not authorize a publish or latest update.
    }
    if (code === "E404") return [];
    throw error;
  }
  const versions = JSON.parse(output);
  if (typeof versions === "string") return [versions];
  if (Array.isArray(versions) && versions.every((version) => typeof version === "string"))
    return versions;
  throw new Error(`Invalid registry versions response for ${spec}`);
}

async function publishAll() {
  for (const path of sorted) {
    const pkg = pkgMap.get(path);
    const { name, version } = pkg;

    // Idempotent skip — handles retries without failing.
    if (registryVersions(`${name}@${version}`).includes(version)) {
      console.log(`${name}@${version} already published — skipping`);
      continue;
    }
    // Publication is serialized across versions in CI. Older recovery and prereleases must
    // not regress the shared latest dist-tag or hit npm's implicit-latest version guard.
    const prerelease = version.split("+")[0].includes("-");
    const tag =
      prerelease || registryVersions(`${name}@>${version}`).length > 0
        ? `release-${version}`
        : "latest";

    console.log(`Packing ${name}@${version} from staged copy ...`);
    const tarballPath = await packStaged(resolve(path), { outDir: tarballDir });
    verifyTarball(tarballPath, { release: true });

    console.log(`Publishing ${name}@${version} from ${tarballPath} ...`);
    await publishTarball(name, version, [
      "publish",
      tarballPath,
      "--access",
      "public",
      "--provenance",
      "--tag",
      tag,
    ]);
  }
}

/** npm failures that a later attempt can pass: Sigstore transparency log, registry 5xx, network. */
const TRANSIENT_PUBLISH_ERROR =
  /TLOG_CREATE_ENTRY_ERROR|\bE5\d\d\b|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up/;
const PUBLISH_RETRY_DELAY_MS = Number(process.env.SUPI_PUBLISH_RETRY_DELAY_MS ?? 20_000);

/**
 * Publish one tarball and retry once after a transient npm failure, so one Sigstore or registry
 * hiccup does not leave a partial release that needs a manual `publish_tag` run. npm's stderr is
 * passed through; a version that reached the registry despite the error counts as published.
 */
async function publishTarball(name, version, args) {
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync("npm", args, { stdio: ["inherit", "inherit", "pipe"] });
      return;
    } catch (error) {
      const stderr = String(error.stderr ?? "");
      process.stderr.write(stderr);
      if (attempt > 1 || !TRANSIENT_PUBLISH_ERROR.test(stderr)) throw error;
      console.log(`Transient npm failure for ${name}@${version}; retrying once ...`);
      await new Promise((done) => setTimeout(done, PUBLISH_RETRY_DELAY_MS));
      if (registryVersions(`${name}@${version}`).includes(version)) {
        console.log(`${name}@${version} reached the registry despite the error`);
        return;
      }
    }
  }
}

try {
  await publishAll();
} finally {
  rmSync(tarballDir, { recursive: true, force: true });
}
