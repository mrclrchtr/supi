import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fixedSupiProjectTrust, loadAutomaticExclusionPatterns } from "@mrclrchtr/supi-core/config";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LspRuntimeController } from "../../src/session/runtime-controller.ts";
import { getWorkspaceLspRuntime } from "../../src/session/runtime-registry.ts";
import { disabledDefaultServers } from "../helpers/disabled-default-servers.ts";

const TMP_DIRS: string[] = [];

function makeProjectDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lsp-runtime-test-"));
  TMP_DIRS.push(dir);
  return dir;
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of TMP_DIRS) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Already cleaned up
    }
  }
  TMP_DIRS.length = 0;
});

// ── automatic exclusions ──────────────────────────────────────

describe("automatic exclusion loader", () => {
  it("returns defaults when no config exists", () => {
    const tmpDir = makeProjectDir();
    vi.stubEnv("PI_CODING_AGENT_DIR", path.join(tmpDir, ".pi", "agent"));
    expect(loadAutomaticExclusionPatterns(tmpDir, { trust: fixedSupiProjectTrust(true) })).toEqual(
      [],
    );
  });

  it("reads project exclusion patterns from code-intelligence", () => {
    const tmpDir = makeProjectDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({ "code-intelligence": { exclude: ["**/*.test.ts"] } }),
    );

    expect(loadAutomaticExclusionPatterns(tmpDir, { trust: fixedSupiProjectTrust(true) })).toEqual([
      "**/*.test.ts",
    ]);
  });
});

// ── Runtime controller ────────────────────────────────────────

describe("LspRuntimeController", () => {
  it("creates a controller that can be started and shut down", async () => {
    const tmpDir = makeProjectDir();

    const controller = new LspRuntimeController(tmpDir, undefined, {
      trust: fixedSupiProjectTrust(true),
    });
    expect(controller.cwd).toBe(tmpDir);
    expect(controller.kind).toBe("initial");

    // Shutdown without start should be safe
    await controller.shutdown();
  });

  it("publishes a migration error before automatic LSP work starts", async () => {
    const tmpDir = makeProjectDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({ lsp: { exclude: ["fixtures/"] } }),
    );

    const controller = new LspRuntimeController(tmpDir, undefined, {
      trust: fixedSupiProjectTrust(true),
    });
    const result = await controller.start();

    expect(result).toMatchObject({
      kind: "unavailable",
      reason: expect.stringContaining("lsp.exclude"),
    });
    expect(controller.getConfigurationError()).toContain('"lsp.exclude" was removed');
    expect(controller.workspaceRuntime).toBeNull();
    await controller.shutdown();
  });

  it("refuses to load configuration when the agent directory changes during startup and recovers", async () => {
    const tmpDir = makeProjectDir();
    const ownerAgentDir = makeProjectDir();
    const foreignAgentDir = makeProjectDir();
    vi.stubEnv("PI_CODING_AGENT_DIR", ownerAgentDir);
    const disabledServers = disabledDefaultServers(tmpDir);
    fs.mkdirSync(path.join(ownerAgentDir, "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(ownerAgentDir, "supi", "config.json"),
      JSON.stringify({ lsp: { servers: disabledServers } }),
    );
    fs.mkdirSync(path.join(foreignAgentDir, "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(foreignAgentDir, "supi", "config.json"),
      JSON.stringify({ lsp: { exclude: ["fixtures/"] } }),
    );

    const controller = new LspRuntimeController(tmpDir, undefined, {
      trust: fixedSupiProjectTrust(true),
      isConfigurationCurrent: () => process.env.PI_CODING_AGENT_DIR === ownerAgentDir,
    });

    const pending = controller.start();
    vi.stubEnv("PI_CODING_AGENT_DIR", foreignAgentDir);
    const refused = await pending;

    expect(refused).toEqual({
      kind: "unavailable",
      reason: expect.stringContaining("Pi agent directory changed"),
    });
    expect(controller.getConfigurationError()).toContain("Pi agent directory changed");
    expect(controller.getConfigurationError()).not.toContain("lsp.exclude");
    expect(controller.workspaceRuntime).toBeNull();

    vi.stubEnv("PI_CODING_AGENT_DIR", ownerAgentDir);
    const recovered = await controller.start();

    expect(recovered).toEqual({
      kind: "disabled",
      message: "All language servers are disabled by configuration.",
    });
    expect(controller.getConfigurationError()).toBeNull();
    expect(controller.kind).toBe("disabled");
    await controller.shutdown();
  });

  it("still respects per-language lsp.servers.<lang>.enabled: false", async () => {
    // Per-language disable remains the supported way to opt out.
    const tmpDir = makeProjectDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            typescript: { enabled: false },
          },
        },
      }),
    );

    const controller = new LspRuntimeController(tmpDir, undefined, {
      trust: fixedSupiProjectTrust(true),
    });
    const result = await controller.start();
    // Should not be disabled — per-language disable still allows other servers
    expect(result.kind).not.toBe("disabled");
    expect(["ready", "unavailable"]).toContain(result.kind);
  });

  it("publishes disabled when every language-server route is disabled", async () => {
    const tmpDir = makeProjectDir();
    const languages = [
      "bash",
      "c",
      "go",
      "html",
      "java",
      "kotlin",
      "latex",
      "python",
      "r",
      "ruby",
      "rust",
      "sql",
      "typescript",
    ];
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: Object.fromEntries(languages.map((language) => [language, { enabled: false }])),
        },
      }),
    );

    const controller = new LspRuntimeController(tmpDir, undefined, {
      trust: fixedSupiProjectTrust(true),
    });
    const result = await controller.start();

    expect(result).toEqual({
      kind: "disabled",
      message: "All language servers are disabled by configuration.",
    });
    expect(controller.kind).toBe("disabled");
    expect(controller.workspaceRuntime).toBeNull();
    expect(getWorkspaceLspRuntime(tmpDir)).toEqual({ kind: "disabled" });
    await controller.shutdown();
  });

  it("exposes only the workspace runtime in ready state after start", async () => {
    const tmpDir = makeProjectDir();
    fs.writeFileSync(path.join(tmpDir, "package.json"), JSON.stringify({ name: "test-project" }));

    const controller = new LspRuntimeController(tmpDir, undefined, {
      trust: fixedSupiProjectTrust(true),
    });
    const result = await controller.start();

    if (result.kind === "ready") {
      expect(controller.kind).toBe("ready");
      expect(controller.workspaceRuntime).toBe(result.runtime);
      expect(controller.projectServers).toBeDefined();
      expect(controller).not.toHaveProperty("manager");
    }
    // In CI without any language servers, it may be "unavailable" or "ready" with no servers
    // Either is valid — we just test the shape
    expect(["ready", "unavailable", "disabled"]).toContain(result.kind);
  }, 10000);
});
