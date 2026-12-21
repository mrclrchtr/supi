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

/** Only a 404 means missing (null). An existing package may have no latest tag (undefined). */
async function latestVersion(name) {
  const response = await fetch(`${registry}/${name.replace("/", "%2f")}`, {
    headers: { accept: "application/vnd.npm.install-v1+json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${name}: registry answered HTTP ${response.status}`);
  return (await response.json())["dist-tags"]?.latest;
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

/** A version can be readable before the registry exposes the corresponding tag. */
async function pendingStatus(name, version) {
  try {
    const latest = await latestVersion(name);
    if (latest === version) return null;
    const response = await fetch(`${registry}/${name}/${encodeURIComponent(version)}`, {
      signal: AbortSignal.timeout(10_000),
    });
    let visibility;
    if (response.status === 404) visibility = "not visible";
    else if (!response.ok) visibility = `HTTP ${response.status}`;
    else
      visibility = (await response.json()).version === version ? "visible" : "unexpected response";
    const tag = latest === null ? "package not visible" : (latest ?? "no latest");
    return `${tag} (${version} ${visibility})`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function waitForLatest(version, timeoutSeconds, intervalSeconds) {
  const names = publicPackageNames();
  const deadline = Date.now() + timeoutSeconds * 1000;
  let checking = names;
  let previous;
  for (;;) {
    const statuses = await Promise.all(
      checking.map(async (name) => [name, await pendingStatus(name, version)]),
    );
    const pending = statuses.filter(([, status]) => status !== null);
    const timedOut = Date.now() + intervalSeconds * 1000 >= deadline;
    // Confirm both success and timeout together: previously matching tags may have moved.
    if (checking !== names && (pending.length === 0 || timedOut)) {
      checking = names;
      continue;
    }
    if (pending.length === 0) {
      console.log(`All ${names.length} public packages have dist-tags.latest ${version}.`);
      return true;
    }
    const report = pending.map(([name, status]) => `- ${name}: ${status}`).join("\n");
    if (timedOut) {
      console.error(`After ${timeoutSeconds}s, dist-tags.latest is not ${version} for:\n${report}`);
      return false;
    }
    if (report !== previous) {
      console.log(
        `${names.length - pending.length}/${names.length} at ${version}; waiting for:\n${report}`,
      );
      previous = report;
    }
    checking = pending.map(([name]) => name);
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
