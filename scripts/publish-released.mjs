#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { packStaged } from "./pack-staged.mjs";
import { prereleaseTag } from "./publish.mjs";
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

const tarballDir = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), "supi-publish-"));
let readyForUpload = false;

/** Only E404 denotes absence; a bare package without a latest tag returns empty stdout. */
function npmView(spec) {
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
    if (code === "E404") return null;
    throw error;
  }
  return output;
}

function packageExists(name) {
  const output = npmView(name);
  if (output === null) return false;
  if (!output.trim()) return true;
  const version = JSON.parse(output);
  if (typeof version !== "string" || !version.trim())
    throw new Error(`Invalid registry version for ${name}`);
  return true;
}

/** Let npm resolve SemVer ranges. Exact and range queries require a version on success. */
function registryVersions(spec) {
  const output = npmView(spec);
  if (output === null) return [];
  const response = JSON.parse(output);
  const versions = Array.isArray(response) ? response : [response];
  if (versions.length && versions.every((version) => typeof version === "string" && version.trim()))
    return versions;
  throw new Error(`Invalid registry versions response for ${spec}`);
}

async function packVerified(path) {
  const { name, version } = pkgMap.get(path);
  console.log(`Packing ${name}@${version} from staged copy ...`);
  const tarballPath = await packStaged(resolve(path), { outDir: tarballDir });
  verifyTarball(tarballPath, { release: true });
  return tarballPath;
}

/** Expose the fresh directory to Actions only after the entire bootstrap set verifies. */
async function blockForBootstrap(missing) {
  const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, RELEASE_VERSION: version } = process.env;
  const names = missing.map((path) => pkgMap.get(path).name);
  const message = `npm bootstrap required for ${names.join(", ")}. No packages published.`;
  console.error(`::error::${message}`);
  process.exitCode = 1;
  if (!process.env.GITHUB_OUTPUT) return;
  if (!/^\d+$/.test(run) || !/^\d+$/.test(attempt)) throw new Error("Invalid Actions run identity");
  const artifact = `npm-bootstrap-${run}-${attempt}`;
  const commands = [
    `mkdir ${artifact}`,
    `gh run download ${run} --repo mrclrchtr/supi --name ${artifact} --dir ${artifact}`,
  ];
  // Leave npm's implicit latest guard in place if a newer stable release beats the operator.
  const prerelease = prereleaseTag(version);
  const tag = prerelease ? ` --tag ${prerelease}` : "";
  for (const path of missing) {
    const { name } = pkgMap.get(path);
    const file = basename(await packVerified(path));
    if (!/^[\w.+-]+\.tgz$/.test(file)) throw new Error("Unsafe tarball filename");
    commands.push(`npm publish ./${artifact}/${file} --access public${tag}`);
    commands.push(`npm trust github ${name} --repo mrclrchtr/supi --file ci.yml --allow-publish`);
  }
  commands.push(
    `gh workflow run ci.yml --repo mrclrchtr/supi --ref main -f publish_tag=v${version}`,
  );
  const summary = [
    `## ${message}`,
    "Use a fresh directory and npm 11.15+ with 2FA. After interruption, resume at the first unfinished command.",
    "Retry CI promptly: new packages may require unbundled dependencies that only the retry publishes.",
    "```sh",
    commands.join(" &&\n"),
    "```",
    "",
  ].join("\n");
  console.error(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  appendFileSync(process.env.GITHUB_OUTPUT, `bootstrap_dir=${tarballDir}\n`);
  readyForUpload = true;
}

async function publishAll() {
  const missing = [];
  const pending = [];
  for (const path of sorted) {
    const pkg = pkgMap.get(path);
    const { name, version } = pkg;

    if (!/^@mrclrchtr\/[a-z0-9][a-z0-9._-]*$/.test(name)) throw new Error("Unsafe package name");
    // Idempotent skip — handles retries without failing.
    if (registryVersions(`${name}@${version}`).includes(version)) {
      console.log(`${name}@${version} already published — skipping`);
      continue;
    }
    // A missing version alone does not mean the package needs a first publication.
    if (!packageExists(name)) missing.push(path);
    else pending.push(path);
  }
  if (missing.length) return blockForBootstrap(missing);

  // Resolve every dist-tag before the first write. Publication is serialized across versions
  // in CI; older recovery and prereleases must not move latest backwards.
  const plan = pending.map((path) => {
    const { name, version } = pkgMap.get(path);
    const tag =
      prereleaseTag(version) ??
      (registryVersions(`${name}@>${version}`).length > 0
        ? `release-${version.split("+")[0]}`
        : "latest");
    return { path, name, version, tag };
  });
  for (const { path, name, version, tag } of plan) {
    const tarballPath = await packVerified(path);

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
  if (!readyForUpload) rmSync(tarballDir, { recursive: true, force: true });
}
