#!/usr/bin/env node
/**
 * Report the npm registry state of the public SuPi packages around a release.
 *
 * Usage:
 *   node scripts/release-registry.mjs                  # packages not yet on npm
 *   node scripts/release-registry.mjs --wait X.Y.Z     # wait until every dist-tags.latest is X.Y.Z
 *     [--timeout <seconds>] [--interval <seconds>]
 *
 * CI cannot publish a package that is not on npm yet (see "New packages" in
 * docs/conventions/release-preparation.md). After a release, the last published packages can
 * take several minutes to show the new latest version; `--wait` polls instead of fixed sleeps.
 * SUPI_NPM_REGISTRY overrides the registry URL.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const registry = (process.env.SUPI_NPM_REGISTRY ?? "https://registry.npmjs.org").replace(/\/$/, "");

/** Names of the non-private workspace packages. */
function publicPackageNames() {
  const names = [];
  for (const entry of readdirSync("packages", { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(join("packages", entry.name, "package.json"), "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (manifest.private !== true) names.push(manifest.name);
  }
  return names.sort((left, right) => left.localeCompare(right));
}

/** The latest version of a package, or null when the registry does not know it. */
async function latestVersion(name) {
  const response = await fetch(`${registry}/${name.replace("/", "%2f")}`, {
    headers: { accept: "application/vnd.npm.install-v1+json" },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${name}: registry answered HTTP ${response.status}`);
  return (await response.json())["dist-tags"]?.latest ?? null;
}

async function latestVersions(names) {
  return Object.fromEntries(
    await Promise.all(names.map(async (name) => [name, await latestVersion(name)])),
  );
}

async function reportMissing() {
  const names = publicPackageNames();
  const missing = Object.entries(await latestVersions(names))
    .filter(([, latest]) => latest === null)
    .map(([name]) => name);
  if (missing.length === 0) {
    console.log(`All ${names.length} public packages are on npm.`);
    return;
  }
  console.log(
    `Not on npm yet; CI cannot publish these until they are bootstrapped (docs/conventions/release-preparation.md § New packages):\n${missing.map((name) => `- ${name}`).join("\n")}`,
  );
}

async function waitForLatest(version, timeoutSeconds, intervalSeconds) {
  const names = publicPackageNames();
  const deadline = Date.now() + timeoutSeconds * 1000;
  for (;;) {
    let pending;
    try {
      pending = Object.entries(await latestVersions(names)).filter(
        ([, latest]) => latest !== version,
      );
    } catch (error) {
      // A registry hiccup during propagation is worth another poll, not a failed release check.
      pending = [["registry", error instanceof Error ? error.message : String(error)]];
    }
    if (pending.length === 0) {
      console.log(`All ${names.length} public packages have dist-tags.latest ${version}.`);
      return true;
    }
    if (Date.now() + intervalSeconds * 1000 > deadline) {
      console.error(
        `After ${timeoutSeconds}s, dist-tags.latest is not ${version} for:\n${pending.map(([name, latest]) => `- ${name}: ${latest ?? "not on npm"}`).join("\n")}`,
      );
      return false;
    }
    await new Promise((done) => setTimeout(done, intervalSeconds * 1000));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { values } = parseArgs({
      options: {
        wait: { type: "string" },
        timeout: { type: "string", default: "900" },
        interval: { type: "string", default: "20" },
      },
    });
    if (values.wait) {
      const ok = await waitForLatest(values.wait, Number(values.timeout), Number(values.interval));
      if (!ok) process.exitCode = 1;
    } else {
      await reportMissing();
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
