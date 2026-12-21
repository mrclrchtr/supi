import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { validateReleaseIdentity } from "../release-validation.mjs";
import { createReleaseFixture } from "./helpers/release-fixture.mjs";

let fixture;
function useReleaseFixture() {
  beforeEach(() => {
    fixture = createReleaseFixture();
  });
  afterEach(() => {
    fixture.cleanup();
  });
}

function expectBlocked(result, fields) {
  expect(result.status, result.stderr).toBe(1);
  for (const field of fields) expect(result.stderr).toContain(field);
  expect(fixture.events()).toEqual([]);
}

describe("release identity syntax", () => {
  it.each([
    ["RELEASE_SHA", undefined],
    ["RELEASE_SHA", ""],
    ["RELEASE_SHA", "main"],
    ["RELEASE_SHA", "abcd123"],
    ["RELEASE_SHA", `${"a".repeat(40)}\n`],
    ["RELEASE_VERSION", undefined],
    ["RELEASE_VERSION", ""],
    ["RELEASE_VERSION", "v6.3.1"],
    ["RELEASE_VERSION", "6.3"],
    ["RELEASE_VERSION", "06.3.1"],
    ["RELEASE_VERSION", "6.3.1-01"],
    ["RELEASE_VERSION", "6.3.1 "],
    ["RELEASE_VERSION", "6.3.1\n"],
  ])("rejects invalid %s value %j", (field, value) => {
    const identity = { RELEASE_SHA: "a".repeat(40), RELEASE_VERSION: "6.3.1", [field]: value };
    expect(() => validateReleaseIdentity(identity.RELEASE_SHA, identity.RELEASE_VERSION)).toThrow(
      new RegExp(`^${field}: expected .+; actual `),
    );
  });
});

describe("release identity validation", () => {
  useReleaseFixture();

  it("rejects an invalid release identity before npm access", () => {
    expectBlocked(fixture.run({ RELEASE_VERSION: "v6.3.1" }), [
      "RELEASE_VERSION",
      "expected",
      "actual",
    ]);
  });

  it("rejects another commit even when package versions match", () => {
    const suppliedSha = "a".repeat(40);
    expectBlocked(fixture.run({ RELEASE_SHA: suppliedSha }), ["HEAD", suppliedSha, fixture.sha]);
  });

  it.each([
    ["package.json", { version: "6.3.0" }, "version"],
    ["package.json", { version: undefined }, "version"],
    ["packages/a-app/package.json", { version: "6.3.0" }, "version"],
    ["packages/z-core/package.json", { version: "6.3.0" }, "version"],
    ["packages/z-core/package.json", { version: undefined }, "version"],
    ["packages/z-core/package.json", { version: 631 }, "version"],
    ["packages/z-core/package.json", { name: undefined }, "name"],
    ["packages/z-core/package.json", { private: "false" }, "private"],
  ])("rejects invalid %s data before the first npm command", (path, fields, field) => {
    fixture.updateJson(path, fields);
    // Validate the checkout files against the unchanged release HEAD, as for malformed JSON.
    const result = fixture.run({
      TEST_NPM_EXISTING: JSON.stringify([
        "@mrclrchtr/test-app@6.3.1",
        "@mrclrchtr/test-core@6.3.0",
      ]),
    });
    expectBlocked(result, [path, field, "expected", "actual"]);
    if (fields.version === "6.3.0") {
      expect(result.stderr).toContain('expected "6.3.1"; actual "6.3.0"');
    }
  });

  it.each(["package.json", "packages/z-core/package.json"])(
    "rejects unreadable or invalid JSON in %s",
    (path) => {
      writeFileSync(join(fixture.cwd, path), "not JSON");
      expectBlocked(fixture.run(), [path, "expected a readable JSON object"]);
      rmSync(join(fixture.cwd, path));
      expectBlocked(fixture.run(), [path, "expected a readable JSON object"]);
    },
  );

  it.each([null, [], "6.3.1"])("rejects a non-object manifest %j", (value) => {
    fixture.writeJson("packages/z-core/package.json", value);
    expectBlocked(fixture.run(), ["packages/z-core/package.json", "expected a JSON object"]);
  });

  it("does not accept an empty package set as a successful release", () => {
    rmSync(join(fixture.cwd, "packages/a-app"), { recursive: true });
    rmSync(join(fixture.cwd, "packages/z-core"), { recursive: true });
    expectBlocked(fixture.run(), ["packages/", "at least one public package", "actual 0"]);
  });

  it.each([
    [undefined, "expected a readable regular file"],
    ["## Unreleased\n\n- A pending fix.\n", "invalid version heading"],
    ["## [6.3.2]\n\n- A future fix.\n", "newer than package version 6.3.1"],
  ])("rejects invalid Extension Package notes before npm access: %j", (content, error) => {
    fixture.updateJson("packages/a-app/package.json", { pi: { extensions: ["./extension.ts"] } });
    if (content !== undefined)
      writeFileSync(join(fixture.cwd, "packages/a-app/CHANGELOG.md"), content);
    expectBlocked(fixture.run(), ["CHANGELOG.md", error]);
  });

  it("accepts older package notes when an unchanged package advances with the release", () => {
    fixture.updateJson("packages/a-app/package.json", { pi: { extensions: ["./extension.ts"] } });
    writeFileSync(
      join(fixture.cwd, "packages/a-app/CHANGELOG.md"),
      "## [6.3.0]\n\n- Last user-visible change.\n",
    );
    const result = fixture.run({ RELEASE_SHA: fixture.commit() }, { validateOnly: true });
    expect(result.status, result.stderr).toBe(0);
    expect(fixture.events()).toEqual([]);
  });

  it("validates without npm access before workspace dependency setup", () => {
    const result = fixture.run({}, { validateOnly: true });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Validated release 6.3.1: 2 public packages.");
    expect(fixture.events()).toEqual([]);
  });
});

describe("direct publication", () => {
  useReleaseFixture();

  it("allows future notes for development packing but blocks publishing until corrected", {
    timeout: 15_000,
  }, () => {
    fixture.updateJson("packages/a-app/package.json", { pi: { extensions: ["./extension.ts"] } });
    const changelog = join(fixture.cwd, "packages/a-app/CHANGELOG.md");
    writeFileSync(changelog, "## [6.4.0]\n\n- Upcoming behavior.\n");
    // A workspace-local symlink also exercises this CLI on Linux, where /tmp is deliberately refused.
    const parent = mkdtempSync(join(process.cwd(), "node_modules", ".supi-direct-publish-"));
    const packageDir = join(parent, "extension");
    symlinkSync(join(fixture.cwd, "packages/a-app"), packageDir, "dir");
    const run = (args) =>
      spawnSync(
        process.execPath,
        [fileURLToPath(new URL("../publish.mjs", import.meta.url)), packageDir, ...args],
        { env: fixture.env, encoding: "utf8", timeout: 10_000 },
      );
    try {
      const development = run([]);
      expect(development.status, development.stderr).toBe(0);
      expect(fixture.events().map((event) => event.args[0])).toEqual(["pack"]);
      rmSync(fixture.env.TEST_NPM_LOG);

      expectBlocked(run(["--bootstrap"]), ["CHANGELOG.md", "newer than package version 6.3.1"]);
      expectBlocked(run(["--publish"]), ["CHANGELOG.md", "newer than package version 6.3.1"]);

      writeFileSync(changelog, "## [6.3.0]\n\n- Last user-visible change.\n");
      expect(run(["--publish", "--bootstrap"]).status).toBe(1);
      const bootstrap = run(["--bootstrap"]);
      expect(bootstrap.status, bootstrap.stderr).toBe(0);
      expect(bootstrap.stdout).toMatch(/^npm publish '.+\.tgz' --access public$/m);
      expect(fixture.events().map((event) => event.args[0])).toEqual(["pack"]);
      rmSync(fixture.env.TEST_NPM_LOG);
      const publication = run(["--publish"]);
      expect(publication.status, publication.stderr).toBe(0);
      expect(fixture.events().map((event) => event.args[0])).toEqual(["pack", "publish"]);

      fixture.updateJson("packages/a-app/package.json", { version: "6.3.2-rc.1" });
      const preview = run(["--bootstrap"]);
      expect(preview.status, preview.stderr).toBe(0);
      expect(preview.stdout).toContain("--tag 'release-6.3.2-rc.1'");
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});

// These cases create and verify real archives across several subprocesses.
describe("release publication", { timeout: 15_000 }, () => {
  useReleaseFixture();
  beforeEach(() => {
    fixture.env.GITHUB_RUN_ID = "123";
    fixture.env.GITHUB_RUN_ATTEMPT = "2";
    fixture.env.GITHUB_OUTPUT = join(fixture.cwd, "outputs");
    fixture.env.GITHUB_STEP_SUMMARY = join(fixture.cwd, "summary");
    fixture.env.RUNNER_TEMP = fixture.cwd;
    // Bare specs model existing packages independent of the requested version.
    fixture.env.TEST_NPM_EXISTING = JSON.stringify(["@mrclrchtr/test-core", "@mrclrchtr/test-app"]);
  });

  it("checks all versions again when publication starts after validation", () => {
    const validation = fixture.run({}, { validateOnly: true });
    expect(validation.status, validation.stderr).toBe(0);
    fixture.updateJson("packages/z-core/package.json", { version: "6.3.0" });
    expectBlocked(fixture.run(), [
      "packages/z-core/package.json#version",
      'expected "6.3.1"; actual "6.3.0"',
    ]);
  });

  it("blocks every npm write when a later package needs its first publication", () => {
    const result = fixture.run({ TEST_NPM_EXISTING: '["@mrclrchtr/test-core"]' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("@mrclrchtr/test-app");
    expect(fixture.events().some(({ args }) => args[0] === "publish")).toBe(false);
    expect(readFileSync(fixture.env.GITHUB_STEP_SUMMARY, "utf8")).not.toContain("test-core");
  });

  it("hands off all first publications in dependency order with exact recovery commands", () => {
    const result = fixture.run({ TEST_NPM_EXISTING: "[]" });
    expect(result.status).toBe(1);
    expect(fixture.events().some(({ args }) => args[0] === "publish")).toBe(false);
    const output = readFileSync(fixture.env.GITHUB_OUTPUT, "utf8");
    const dir = output.match(/^bootstrap_dir=(.+)$/m)[1];
    expect(readdirSync(dir).sort()).toEqual([
      "-mrclrchtr-test-app-6.3.1.tgz",
      "-mrclrchtr-test-core-6.3.1.tgz",
    ]);
    const summary = readFileSync(fixture.env.GITHUB_STEP_SUMMARY, "utf8");
    expect(summary).toContain(
      "gh run download 123 --repo mrclrchtr/supi --name npm-bootstrap-123-2 --dir npm-bootstrap-123-2",
    );
    expect(summary.match(/npm publish [^\n&]+/g).map((cmd) => cmd.trim())).toEqual([
      "npm publish ./npm-bootstrap-123-2/-mrclrchtr-test-core-6.3.1.tgz --access public",
      "npm publish ./npm-bootstrap-123-2/-mrclrchtr-test-app-6.3.1.tgz --access public",
    ]);
    for (const name of ["test-core", "test-app"]) {
      expect(summary).toContain(
        `npm trust github @mrclrchtr/${name} --repo mrclrchtr/supi --file ci.yml --allow-publish`,
      );
    }
    expect(summary).toContain(
      "gh workflow run ci.yml --repo mrclrchtr/supi --ref main -f publish_tag=v6.3.1",
    );
  });

  it("withholds the whole artifact when the second archive fails verification", () => {
    fixture.updateJson("packages/a-app/package.json", { description: "workspace: leaked" });
    const result = fixture.run({ TEST_NPM_EXISTING: "[]" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("package.json with 'workspace:' protocol");
    expect(existsSync(fixture.env.GITHUB_OUTPUT)).toBe(false);
    expect(readdirSync(fixture.cwd).some((entry) => entry.startsWith("supi-publish-"))).toBe(false);
  });

  it("publishes every public package at the release version in dependency order", () => {
    const result = fixture.run();
    expect(result.status, result.stderr).toBe(0);
    const events = fixture.events();
    expect(events.filter(({ args }) => args[0] !== "view").map(({ args }) => args[0])).toEqual([
      "pack",
      "publish",
      "pack",
      "publish",
    ]);
    const published = events.filter((event) => event.args[0] === "publish");
    expect(published.map((event) => event.manifest)).toEqual([
      { name: "@mrclrchtr/test-core", version: "6.3.1" },
      {
        name: "@mrclrchtr/test-app",
        version: "6.3.1",
        dependencies: { "@mrclrchtr/test-core": "6.3.1" },
      },
    ]);
    for (const event of published) {
      expect(event.args.slice(2)).toEqual([
        "--access",
        "public",
        "--provenance",
        "--tag",
        "latest",
      ]);
      expect(existsSync(event.args[1])).toBe(false);
    }
  });

  it("skips an existing version and publishes a new version for a package without latest", () => {
    const result = fixture.run({
      TEST_NPM_NO_LATEST: "@mrclrchtr/test-app",
      TEST_NPM_EXISTING: JSON.stringify(["@mrclrchtr/test-core@6.3.1", "@mrclrchtr/test-app"]),
    });
    expect(result.status, result.stderr).toBe(0);
    const events = fixture.events();
    expect(events.map((event) => event.args[0])).toEqual([
      "view",
      "view",
      "view",
      "view",
      "pack",
      "publish",
    ]);
    expect(events.at(-1).manifest.name).toBe("@mrclrchtr/test-app");
    expect(events.at(-1).manifest.version).toBe("6.3.1");
    expect(result.stdout).toContain("@mrclrchtr/test-core@6.3.1 already published");
  });

  it("recovers an older partial release without moving latest backwards", () => {
    const result = fixture.run({
      TEST_NPM_EXISTING: JSON.stringify(["@mrclrchtr/test-core@6.3.1", "@mrclrchtr/test-app"]),
      TEST_NPM_NEWER: JSON.stringify({ "@mrclrchtr/test-app": ["6.4.0", "7.0.0"] }),
    });
    expect(result.status, result.stderr).toBe(0);
    const published = fixture.events().filter((event) => event.args[0] === "publish");
    expect(published).toHaveLength(1);
    expect(published[0].manifest).toMatchObject({ name: "@mrclrchtr/test-app", version: "6.3.1" });
    expect(published[0].args.slice(-2)).toEqual(["--tag", "release-6.3.1"]);
  });

  it("fails closed before publication on a malformed later registry response", () => {
    const result = fixture.run({ TEST_NPM_NEWER: JSON.stringify({ "@mrclrchtr/test-app": [] }) });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Invalid registry versions response");
    expect(fixture.events().some(({ args }) => args[0] === "publish")).toBe(false);
    expect(existsSync(fixture.env.GITHUB_OUTPUT)).toBe(false);
  });

  it.each(["E403", "E500", "ENOTFOUND"])(
    "does not publish on registry lookup failure %s",
    (code) => {
      const result = fixture.run({ TEST_NPM_VIEW_ERROR: code });
      expect(result.status).not.toBe(0);
      expect(fixture.events().map((event) => event.args[0])).toEqual(["view"]);
    },
  );

  it("succeeds without packing when every target version exists", () => {
    const result = fixture.run({
      TEST_NPM_EXISTING: JSON.stringify([
        "@mrclrchtr/test-core@6.3.1",
        "@mrclrchtr/test-app@6.3.1",
      ]),
    });
    expect(result.status, result.stderr).toBe(0);
    expect(fixture.events().map((event) => event.args)).toEqual([
      ["view", "@mrclrchtr/test-core@6.3.1", "version", "--json"],
      ["view", "@mrclrchtr/test-app@6.3.1", "version", "--json"],
    ]);
  });

  it("accepts a valid prerelease version without changing it", () => {
    fixture.updateJson("package.json", { version: "7.0.0-rc.1+build.2" });
    fixture.updateJson("packages/a-app/package.json", { version: "7.0.0-rc.1+build.2" });
    fixture.updateJson("packages/z-core/package.json", { version: "7.0.0-rc.1+build.2" });
    const result = fixture.run({
      RELEASE_SHA: fixture.commit(),
      RELEASE_VERSION: "7.0.0-rc.1+build.2",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(
      fixture
        .events()
        .filter((event) => event.args[0] === "view")
        .map((event) => event.args[1]),
    ).toEqual([
      "@mrclrchtr/test-core@7.0.0-rc.1+build.2",
      "@mrclrchtr/test-core",
      "@mrclrchtr/test-app@7.0.0-rc.1+build.2",
      "@mrclrchtr/test-app",
    ]);
    const published = fixture.events().filter((entry) => entry.args[0] === "publish");
    expect(published).toHaveLength(2);
    for (const event of published) {
      expect(event.args.slice(-2)).toEqual(["--tag", "release-7.0.0-rc.1"]);
    }

    const bootstrap = fixture.run({
      RELEASE_SHA: fixture.git(["rev-parse", "HEAD"]),
      RELEASE_VERSION: "7.0.0-rc.1+build.2",
      TEST_NPM_EXISTING: "[]",
    });
    expect(bootstrap.status).toBe(1);
    const summary = readFileSync(fixture.env.GITHUB_STEP_SUMMARY, "utf8");
    expect(summary.match(/--tag release-7\.0\.0-rc\.1\s/g)).toHaveLength(2);
  });

  it("retries a transient publication failure once and continues the release", () => {
    const result = fixture.run({
      TEST_NPM_PUBLISH_TRANSIENT: "1",
      SUPI_PUBLISH_RETRY_DELAY_MS: "0",
    });
    expect(result.status, result.stderr).toBe(0);
    const published = fixture.events().filter((event) => event.args[0] === "publish");
    expect(published.map((event) => event.manifest.name)).toEqual([
      "@mrclrchtr/test-core",
      "@mrclrchtr/test-core",
      "@mrclrchtr/test-app",
    ]);
  });

  it("stops when the retry of a transient publication failure fails too", () => {
    const result = fixture.run({
      TEST_NPM_PUBLISH_TRANSIENT: "2",
      SUPI_PUBLISH_RETRY_DELAY_MS: "0",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("TLOG_CREATE_ENTRY_ERROR");
    expect(fixture.events().filter((event) => event.args[0] === "publish")).toHaveLength(2);
  });

  it("stops on publication failure and removes staged tarballs", () => {
    const result = fixture.run({ TEST_NPM_PUBLISH_FAIL: "true" });
    expect(result.status).toBe(1);
    const events = fixture.events();
    expect(events.filter(({ args }) => args[0] !== "view").map(({ args }) => args[0])).toEqual([
      "pack",
      "publish",
    ]);
    expect(existsSync(events.at(-1).args[1])).toBe(false);
  });
});
