#!/usr/bin/env node
// Run real language-server tests (the Vitest `servers` project) on Linux in Docker.
//
// Some servers behave differently per platform: TypeScript 7 watches files
// itself only on macOS and Windows. This script copies the working tree
// (tracked and untracked, non-ignored files) into a Linux container with the
// repository's pinned Node and pnpm, installs dependencies there, provides
// basedpyright like CI, and runs Vitest. gopls, clangd, jdtls, and
// rust-analyzer are not provided; their suites skip.
//
// Usage: node scripts/linux-servers-test.mjs [--platform linux/amd64] [-- <vitest args>]

import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const separator = process.argv.indexOf("--");
const ownArgs = separator === -1 ? process.argv.slice(2) : process.argv.slice(2, separator);
const vitestArgs = separator === -1 ? [] : process.argv.slice(separator + 1);

if (ownArgs.includes("--help")) {
  console.log(
    "Usage: node scripts/linux-servers-test.mjs [--platform <docker platform>] [-- <vitest args>]",
  );
  process.exit(0);
}
const platformIndex = ownArgs.indexOf("--platform");
const platform = platformIndex === -1 ? null : ownArgs[platformIndex + 1];

const miseToml = readFileSync(join(root, ".mise.toml"), "utf8");
const toolVersion = (tool) => {
  const match = new RegExp(`^${tool}\\s*=\\s*"([^"]+)"`, "m").exec(miseToml);
  if (!match) throw new Error(`Missing ${tool} version in .mise.toml`);
  return match[1];
};
const nodeVersion = toolVersion("node");
const pnpmVersion = toolVersion("pnpm");
const pins = JSON.parse(readFileSync(join(root, "scripts/language-baseline/pins.json"), "utf8"));
const basedpyrightVersion = pins.referenceServers.basedpyright.version;

// Deleted but still tracked files would make tar fail.
const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  {
    cwd: root,
    encoding: "utf8",
  },
)
  .split("\0")
  .filter((file) => file && existsSync(join(root, file)));

const quotedVitestArgs = vitestArgs.map((arg) => `'${arg.replaceAll("'", "'\\''")}'`).join(" ");
const containerScript = `
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null
apt-get install -y -qq git python3 make g++ >/dev/null
npm install -g --silent pnpm@${pnpmVersion} basedpyright@${basedpyrightVersion} >/dev/null 2>&1
mkdir -p /repo && cd /repo && tar -xf - 2>/dev/null
git init -q && git add -A >/dev/null && git -c user.email=probe@local -c user.name=probe commit -qm snapshot
pnpm config set store-dir /pnpm-store >/dev/null
echo "Installing dependencies for Linux..."
pnpm install --frozen-lockfile >/tmp/install.log 2>&1 || { tail -40 /tmp/install.log; exit 1; }
export CODE_BASELINE_PYTHON_SERVER="$(command -v basedpyright-langserver)"
echo "Node $(node --version), $(uname -sm), Python server: $CODE_BASELINE_PYTHON_SERVER"
exec pnpm exec vitest run --project servers --reporter=agent ${quotedVitestArgs}
`;

const dockerArgs = [
  "run",
  "--rm",
  "-i",
  ...(platform ? ["--platform", platform] : []),
  "-v",
  "supi-linux-servers-pnpm-store:/pnpm-store",
  `node:${nodeVersion}-slim`,
  "bash",
  "-c",
  containerScript,
];
console.log(`Copying ${files.length} files into node:${nodeVersion}-slim`);
const tar = spawn("tar", ["--null", "-T", "-", "-cf", "-"], {
  cwd: root,
  stdio: ["pipe", "pipe", "inherit"],
  // macOS tar writes extended attributes that GNU tar warns about.
  env: { ...process.env, COPYFILE_DISABLE: "1" },
});
const docker = spawn("docker", dockerArgs, { stdio: [tar.stdout, "inherit", "inherit"] });
tar.stdin.end(files.join("\0"));
docker.on("error", (error) => {
  console.error(`Could not start docker: ${error.message}`);
  process.exit(1);
});
docker.on("exit", (code) => process.exit(code ?? 1));
