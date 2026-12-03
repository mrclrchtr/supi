import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createGunzip } from "node:zlib";
import { clangArchiveMembers, selectClangArtifact } from "./clang-artifacts.mjs";
import { javaRuntimeBuildMarker } from "./prerequisite-evidence.mjs";

// Without options, provision every pinned server for the CI job. To reproduce a baseline failure
// locally, install into a directory of your choice and source the environment file it writes:
//   node scripts/language-baseline/provision.mjs --local <dir> [--only jdtls,gopls]
const SERVER_NAMES = ["clangd", "jdtls", "basedpyright", "gopls", "rust-analyzer"];
const { values: options } = parseArgs({
  options: { local: { type: "string" }, only: { type: "string" } },
});
const localDir = options.local === undefined ? undefined : resolve(options.local);
const selectedServers = options.only?.split(",").map((name) => name.trim()) ?? SERVER_NAMES;
for (const name of selectedServers) {
  if (!SERVER_NAMES.includes(name)) {
    throw new Error(`Unknown server "${name}"; expected one of ${SERVER_NAMES.join(", ")}.`);
  }
}
if (options.only !== undefined && !localDir) {
  throw new Error("--only selects servers for a --local install.");
}
if (!localDir && (process.env.CI !== "true" || !process.env.RUNNER_TEMP)) {
  throw new Error("Run language-server provisioning in an isolated CI job, or pass --local <dir>.");
}
if (!localDir && (!process.env.GITHUB_ENV || !process.env.GITHUB_PATH)) {
  throw new Error("GitHub Actions environment files are required for provisioning.");
}

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const pins = JSON.parse(readFileSync(new URL("./pins.json", import.meta.url), "utf8"));
const clangArtifact = selectClangArtifact(pins, process.platform, process.arch);
const home = localDir
  ? join(localDir, "servers")
  : join(process.env.RUNNER_TEMP, "supi-language-baseline");
const bin = join(home, "bin");
const pythonHome = join(home, "basedpyright");
const rustupHome = join(home, "rustup");
const cargoHome = join(home, "cargo");
// Optional directory restored by actions/cache; ci-env.mjs derives its key from the cached pins.
// A local install keeps its cache next to the servers, so a rerun skips cached downloads.
const cacheRoot = localDir ? join(localDir, "cache") : process.env.SUPI_LANGUAGE_BASELINE_CACHE;
// Environment and PATH entries for the test run: GitHub Actions files in CI, env.sh locally.
const exportedEnvironment = {};
const exportedPaths = [];

rmSync(home, { recursive: true, force: true });
mkdirSync(bin, { recursive: true });

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: "inherit", ...options });
}

function runOutput(command, args, options = {}) {
  return execFileSync(command, args, { encoding: "utf8", ...options }).trim();
}

async function download(url, destination, expectedHash) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  if (!response.body) throw new Error(`Download has no response body: ${url}`);

  const hash = expectedHash ? createHash("sha256") : null;
  const verifyHash = new Transform({
    transform(chunk, _encoding, callback) {
      hash?.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), verifyHash, createWriteStream(destination));
  if (expectedHash) {
    const actualHash = hash.digest("hex");
    if (actualHash !== expectedHash) {
      rmSync(destination, { force: true });
      throw new Error(`SHA-256 mismatch for ${basename(destination)}: ${actualHash}`);
    }
  }
}

function setEnvironment(values) {
  Object.assign(exportedEnvironment, values);
  if (localDir) return;
  appendFileSync(
    process.env.GITHUB_ENV,
    `${Object.entries(values)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n")}\n`,
  );
}

function addPath(value) {
  exportedPaths.push(value);
  if (!localDir) appendFileSync(process.env.GITHUB_PATH, `${value}\n`);
}

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/** Write the local environment file and name the toolchains the selected servers need. */
function writeLocalEnvironment() {
  const lines = [
    ...Object.entries(exportedEnvironment).map(
      ([key, value]) => `export ${key}=${shellQuote(value)}`,
    ),
    ...exportedPaths.map((value) => `export PATH=${shellQuote(value)}:"$PATH"`),
  ];
  const file = join(localDir, "env.sh");
  writeFileSync(file, `${lines.join("\n")}\n`);
  const java = pins.toolchains.java;
  const required = [
    selectedServers.includes("jdtls") && `Java ${java.version} (${java.distribution}) on JAVA_HOME`,
    selectedServers.includes("gopls") && `Go ${pins.toolchains.go}`,
  ].filter(Boolean);
  console.log(`\nSource ${file} before running the real-server tests.`);
  if (required.length > 0) console.log(`The tests also need: ${required.join("; ")}.`);
  if (selectedServers.includes("jdtls")) warnOnJavaMismatch(java.version);
}

/** JDTLS fails to start on an older Java with an unrelated-looking OSGi bundle error. */
function warnOnJavaMismatch(version) {
  const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin/java") : "java";
  const result = spawnSync(java, ["-version"], { encoding: "utf8" });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (!output.includes(javaRuntimeBuildMarker(version))) {
    console.warn(
      `Warning: ${java} is not Java ${version}; JDTLS may fail with "Could not resolve module".`,
    );
  }
}

function rustHost() {
  const architecture = process.arch === "arm64" ? "aarch64" : "x86_64";
  const operatingSystem = process.platform === "darwin" ? "apple-darwin" : "unknown-linux-gnu";
  return `${architecture}-${operatingSystem}`;
}

/**
 * Install one pinned artifact into the cache directory, or reuse it when its marker exists.
 * `identity` names the directory, so a changed pin never reuses an older install. The marker is
 * written last so an interrupted install is never reused from the cache.
 */
async function installCached(name, identity, marker, install) {
  const destination = cacheRoot ? join(cacheRoot, name, identity) : join(home, name);
  const markerFile = join(destination, ".artifact.json");
  if (!existsSync(markerFile)) {
    rmSync(destination, { recursive: true, force: true });
    mkdirSync(destination, { recursive: true });
    await install(destination);
    writeFileSync(markerFile, `${JSON.stringify(marker)}\n`);
  }
  return destination;
}

async function installClangToolchain(pin) {
  const destination = await installCached(
    "llvm",
    pin.sha256,
    { file: pin.file, sha256: pin.sha256 },
    async (directory) => {
      const archive = join(home, pin.file);
      await download(pin.url, archive, pin.sha256);
      run("tar", [
        "-xJf",
        archive,
        "-C",
        directory,
        ...clangArchiveMembers(pin, pins.referenceServers.clangd.version, process.platform),
      ]);
      rmSync(archive, { force: true });
    },
  );

  const llvmBin = findClangBin(destination);
  if (!llvmBin) {
    throw new Error(`Pinned LLVM artifact has no clangd, clang, and clang++ bundle: ${pin.file}`);
  }
  addPath(llvmBin);
  return join(llvmBin, "clangd");
}

function findClangBin(directory) {
  const entries = readdirSync(directory, { withFileTypes: true });
  if (["clangd", "clang", "clang++"].every((name) => existsSync(join(directory, name)))) {
    return directory;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = findClangBin(join(directory, entry.name));
    if (found) return found;
  }
  return null;
}

async function installJdtls() {
  const pin = pins.referenceServers.jdtls;
  // The launcher gets per-workspace -data and -configuration directories, so the install stays
  // unchanged and can be cached.
  const destination = await installCached(
    "jdtls",
    pin.sha256,
    { version: pin.version, artifact: pin.artifact, sha256: pin.sha256 },
    async (directory) => {
      const archive = join(home, pin.artifact);
      await download(pin.url, archive, pin.sha256);
      run("tar", ["-xzf", archive, "-C", directory]);
      rmSync(archive, { force: true });
    },
  );
  const launcher = join(destination, "bin", "jdtls");
  if (!existsSync(launcher))
    throw new Error(`The pinned JDTLS archive has no launcher: ${launcher}`);
  chmodSync(launcher, 0o755);
  return launcher;
}

async function installBasedpyright() {
  const pin = pins.referenceServers.basedpyright;
  run(
    "npm",
    [
      "install",
      "--prefix",
      pythonHome,
      "--no-save",
      "--package-lock=false",
      `${pin.package}@${pin.version}`,
    ],
    { env: { ...process.env, npm_config_cache: join(home, "npm-cache") } },
  );
  const executable = join(pythonHome, "node_modules", ".bin", pin.executable);
  if (!existsSync(executable)) throw new Error(`Missing pinned ${pin.executable}: ${executable}`);
  return executable;
}

async function installGopls() {
  const pin = pins.referenceServers.gopls;
  // `go install` compiles gopls, which takes most of the provisioning time; cache the binary by
  // the gopls and Go versions that produced it.
  const identity = `${pin.version}-go${pins.toolchains.go}`;
  const built = await installCached(
    "gopls",
    identity,
    { version: pin.version, go: pins.toolchains.go },
    (directory) => {
      run("go", ["install", `${pin.module}@v${pin.version}`], {
        env: {
          ...process.env,
          GOBIN: directory,
          GOPATH: join(home, "gopath"),
          GOMODCACHE: join(home, "gomodcache"),
          GOCACHE: join(home, "gocache"),
        },
      });
    },
  );
  const source = join(built, "gopls");
  if (!existsSync(source)) throw new Error(`Missing pinned gopls: ${source}`);
  // Server tests find gopls on PATH, so it lives in the shared bin directory.
  const destination = join(bin, "gopls");
  copyFileSync(source, destination);
  chmodSync(destination, 0o755);
  return destination;
}

async function installRustAnalyzer() {
  const host = rustHost();
  const artifact = pins.referenceServers.rustAnalyzer.artifacts[host];
  if (!artifact) throw new Error(`No pinned standalone Rust Analyzer artifact exists for ${host}.`);
  const rustupInit = join(home, "rustup-init");
  const rustupUrl = `https://static.rust-lang.org/rustup/archive/${pins.toolchains.rustup}/${host}/rustup-init`;
  const rustupHashUrl = `${rustupUrl}.sha256`;
  const expectedHashText = runOutput("curl", [
    "--fail",
    "--silent",
    "--show-error",
    "--location",
    rustupHashUrl,
  ]);
  const expectedHash = expectedHashText.split(/\s+/u)[0];
  run("curl", [
    "--fail",
    "--silent",
    "--show-error",
    "--location",
    rustupUrl,
    "--output",
    rustupInit,
  ]);
  const actualHash = createHash("sha256").update(readFileSync(rustupInit)).digest("hex");
  if (actualHash !== expectedHash)
    throw new Error(`rustup-init ${pins.toolchains.rustup} failed SHA-256 verification.`);
  chmodSync(rustupInit, 0o755);

  const rustEnv = {
    ...process.env,
    CARGO_HOME: cargoHome,
    RUSTUP_HOME: rustupHome,
    RUSTUP_INIT_SKIP_PATH_CHECK: "yes",
  };
  run(
    rustupInit,
    [
      "-y",
      "--no-modify-path",
      "--profile",
      "minimal",
      "--default-toolchain",
      pins.toolchains.rust,
      "--component",
      "rust-src",
    ],
    { env: rustEnv },
  );
  const archive = join(home, artifact.file);
  const analyzer = join(bin, "rust-analyzer");
  await download(artifact.url, archive, artifact.sha256);
  await pipeline(createReadStream(archive), createGunzip(), createWriteStream(analyzer));
  chmodSync(analyzer, 0o755);
  addPath(join(cargoHome, "bin"));
  return analyzer;
}

const selected = (name) => selectedServers.includes(name);
const clangd = selected("clangd") ? await installClangToolchain(clangArtifact) : undefined;
const jdtls = selected("jdtls") ? await installJdtls() : undefined;
const basedpyright = selected("basedpyright") ? await installBasedpyright() : undefined;
const gopls = selected("gopls") ? await installGopls() : undefined;
const rustAnalyzer = selected("rust-analyzer") ? await installRustAnalyzer() : undefined;
const typescriptLanguageServer = join(root, "node_modules", ".bin", "typescript-language-server");
for (const executable of [
  typescriptLanguageServer,
  clangd,
  jdtls,
  basedpyright,
  gopls,
  rustAnalyzer,
]) {
  if (executable !== undefined && !existsSync(executable))
    throw new Error(`Required reference server is missing: ${executable}`);
}

const environment = Object.fromEntries(
  Object.entries({
    CODE_BASELINE_TYPESCRIPT_SERVER: typescriptLanguageServer,
    CODE_BASELINE_PYTHON_SERVER: basedpyright,
    CODE_BASELINE_JDTLS_SERVER: jdtls,
    CODE_BASELINE_GOPLS_SERVER: gopls,
    CODE_BASELINE_RUST_ANALYZER_SERVER: rustAnalyzer,
    CODE_BASELINE_RUSTC: rustAnalyzer && join(cargoHome, "bin", "rustc"),
    CODE_BASELINE_RUSTUP: rustAnalyzer && join(cargoHome, "bin", "rustup"),
    CODE_BASELINE_CLANGD_SERVER: clangd,
    CARGO_HOME: rustAnalyzer && cargoHome,
    RUSTUP_HOME: rustAnalyzer && rustupHome,
    SUPI_LANGUAGE_BASELINE_HOME: home,
  }).filter(([, value]) => value !== undefined),
);
setEnvironment(environment);
addPath(bin);
if (localDir) {
  // A partial local install cannot pass the full prerequisite check; report what it needs instead.
  writeLocalEnvironment();
  process.exit(0);
}

const verified = spawnSync(
  process.execPath,
  [join(root, "scripts/language-baseline/verify-prerequisites.mjs")],
  {
    cwd: root,
    env: { ...process.env, ...environment, PATH: `${bin}:${process.env.PATH}` },
    stdio: "inherit",
  },
);
if (verified.error || verified.status !== 0) {
  throw new Error(
    `Pinned language-server verification failed: ${verified.error?.message ?? verified.status}`,
  );
}
