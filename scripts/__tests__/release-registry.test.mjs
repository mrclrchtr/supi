import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReleaseFixture } from "./helpers/release-fixture.mjs";

const script = fileURLToPath(new URL("../release-registry.mjs", import.meta.url));

let repo;
let server;
let registryUrl;
/** dist-tags.latest per package name; an absent name answers 404. */
let latest;
let requests;
let published;

beforeEach(async () => {
  repo = createReleaseFixture();
  latest = {};
  requests = [];
  published = new Set();
  server = createServer((request, response) => {
    const name = decodeURIComponent(request.url.slice(1));
    requests.push(name);
    if (published.has(name)) {
      response.writeHead(200).end(JSON.stringify({ version: name.split("/").at(-1) }));
      return;
    }
    if (!(name in latest)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ name, "dist-tags": { latest: latest[name] } }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  registryUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  await new Promise((done) => server.close(done));
  repo.cleanup();
});

/** Run the script asynchronously; the fake registry serves from this process. */
function run(...args) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: repo.cwd,
      env: { ...repo.env, SUPI_NPM_REGISTRY: registryUrl },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

describe("release registry state", { timeout: 15_000 }, () => {
  it("lists public packages that are not on npm", async () => {
    latest = { "@mrclrchtr/test-app": "6.3.0" };
    const result = await run();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("- @mrclrchtr/test-core");
    expect(result.stdout).not.toContain("test-app");
  });

  it("does not request bootstrap for an existing package without a latest tag", async () => {
    latest = { "@mrclrchtr/test-app": undefined, "@mrclrchtr/test-core": "6.3.0" };
    const result = await run();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("All 2 public packages are on npm");
  });

  it("polls until every package reports the released latest version", async () => {
    latest = { "@mrclrchtr/test-app": "6.3.1", "@mrclrchtr/test-core": "6.3.0" };
    server.on("request", () => {
      // Keep the same stale tag for two polls before it catches up.
      if (requests.filter((name) => name === "@mrclrchtr/test-core").length === 2) {
        latest["@mrclrchtr/test-core"] = "6.3.1";
      }
    });
    const result = await run("--wait", "6.3.1", "--interval", "0", "--timeout", "10");
    expect(result.status, result.stderr).toBe(0);
    // Report unchanged progress once; check healthy packages only at start and final confirmation.
    expect(result.stdout.match(/1\/2/g)).toHaveLength(1);
    expect(requests.filter((name) => name === "@mrclrchtr/test-app")).toHaveLength(2);
    expect(result.stdout).toContain("All 2 public packages have dist-tags.latest 6.3.1.");
  });

  it("distinguishes a visible version from a missing version without accepting a stale tag", async () => {
    latest = { "@mrclrchtr/test-app": "6.3.0" };
    published.add("@mrclrchtr/test-app/6.3.1");
    const result = await run("--wait", "6.3.1", "--timeout", "0");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("test-app: 6.3.0 (6.3.1 visible)");
    expect(result.stderr).toContain("test-core: package not visible (6.3.1 not visible)");
  });

  it("reports tags that regressed while waiting for another package at timeout", async () => {
    latest = { "@mrclrchtr/test-app": "6.3.1", "@mrclrchtr/test-core": "6.3.0" };
    server.on("request", () => {
      if (requests.filter((name) => name === "@mrclrchtr/test-core").length === 2) {
        latest["@mrclrchtr/test-app"] = "6.3.0";
      }
    });
    const result = await run("--wait", "6.3.1", "--interval", "0.2", "--timeout", "1");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("test-app: 6.3.0");
    expect(result.stderr).toContain("test-core: 6.3.0");
  });

  it("fails with the lagging packages after the timeout", async () => {
    latest = { "@mrclrchtr/test-app": "6.3.1", "@mrclrchtr/test-core": "6.3.0" };
    const result = await run("--wait", "6.3.1", "--interval", "0", "--timeout", "0");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("- @mrclrchtr/test-core: 6.3.0");
  });
});
