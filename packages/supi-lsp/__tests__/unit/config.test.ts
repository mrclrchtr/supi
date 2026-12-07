import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fixedSupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getServerForFile, loadConfig } from "../../src/config/config.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "lsp-config-test-"));
}

describe("loadConfig", () => {
  it("loads defaults when no project config exists", () => {
    const config = loadConfig(os.tmpdir(), { trust: fixedSupiProjectTrust(true) });
    expect(config.servers).toBeDefined();
    expect(config.servers.typescript).toBeDefined();
    expect(config.servers.python).toBeDefined();
    expect(config.servers.rust).toBeDefined();
    expect(config.servers.go).toBeDefined();
    expect(config.servers.c).toBeDefined();
    expect(config.servers.ruby).toBeDefined();
    expect(config.servers.java).toBeDefined();
    expect(config.servers.kotlin).toBeDefined();
    expect(config.servers.latex).toMatchObject({
      command: "texlab",
      args: [],
      fileTypes: ["tex", "bib"],
      rootMarkers: [],
    });
  });

  it("merges project config overrides per language key", () => {
    const tmpDir = makeTmpDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            typescript: { command: "vtsls" },
            zig: { command: "zls", args: [], fileTypes: ["zig"], rootMarkers: ["build.zig"] },
          },
        },
      }),
    );

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true) });
    expect(config.servers.typescript?.command).toBe("vtsls");
    // Omitted fields fall back to defaults
    expect(config.servers.typescript?.args).toEqual(["--stdio"]);
    expect(config.servers.typescript?.fileTypes).toContain("ts");
    // Custom language added
    expect(config.servers.zig).toBeDefined();
    expect(config.servers.zig?.command).toBe("zls");

    fs.rmSync(tmpDir, { recursive: true });
  });

  it("falls back by field when a built-in server override is invalid", () => {
    const tmpDir = makeTmpDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            typescript: {
              command: "vtsls",
              args: "--invalid",
              env: { VALID: "yes", INVALID: 1 },
              unexpected: true,
            },
          },
        },
      }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true) });

    expect(config.servers.typescript?.command).toBe("vtsls");
    expect(config.servers.typescript?.args).toEqual(["--stdio"]);
    expect(config.servers.typescript?.env).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("args, env, unexpected"));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it("emits one warning for invalid built-in fields across config scopes", () => {
    const tmpDir = makeTmpDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "agent", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "agent", "supi", "config.json"),
      JSON.stringify({ lsp: { servers: { typescript: { args: "--invalid" } } } }),
    );
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({ lsp: { servers: { typescript: { env: { INVALID: 1 } } } } }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true), homeDir: tmpDir });

    expect(config.servers.typescript?.args).toEqual(["--stdio"]);
    expect(config.servers.typescript?.env).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("args, env"));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it("skips an invalid custom server definition", () => {
    const tmpDir = makeTmpDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            zig: { command: "zls", args: "--stdio", fileTypes: ["zig"] },
          },
        },
      }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true) });

    expect(config.servers.zig).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    fs.rmSync(tmpDir, { recursive: true });
  });

  it("bounds the warning for an invalid custom server", () => {
    const tmpDir = makeTmpDir();
    const longName = `server-${"n".repeat(700)}`;
    const longField = `field-${"f".repeat(700)}`;
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: { servers: { [longName]: { command: "custom-lsp", [longField]: true } } },
      }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true) });

    expect(config.servers[longName]).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message.length).toBeLessThan(1_100);
    expect(message).toContain("…");
    fs.rmSync(tmpDir, { recursive: true });
  });

  it("skips a custom server when a later scope contains an invalid field", () => {
    const tmpDir = makeTmpDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "agent", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "agent", "supi", "config.json"),
      JSON.stringify({
        lsp: { servers: { zig: { command: "zls", fileTypes: ["zig"] } } },
      }),
    );
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({ lsp: { servers: { zig: { args: "--invalid" } } } }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true), homeDir: tmpDir });

    expect(config.servers.zig).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    fs.rmSync(tmpDir, { recursive: true });
  });

  it("ignores project server overrides when the project is untrusted", () => {
    const tmpDir = makeTmpDir();
    const homeDir = makeTmpDir();
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({ lsp: { servers: { typescript: { command: "project-server" } } } }),
    );
    fs.mkdirSync(path.join(homeDir, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".pi/agent/supi/config.json"),
      JSON.stringify({ lsp: { servers: { typescript: { command: "global-server" } } } }),
    );

    expect(
      loadConfig(tmpDir, { homeDir, trust: fixedSupiProjectTrust(false) }).servers.typescript
        ?.command,
    ).toBe("global-server");
    fs.rmSync(tmpDir, { recursive: true });
    fs.rmSync(homeDir, { recursive: true });
  });

  it("merges global config per language key", () => {
    const tmpDir = makeTmpDir();

    fs.mkdirSync(path.join(tmpDir, ".pi", "agent", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "agent", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            python: { command: "pylsp" },
          },
        },
      }),
    );

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true), homeDir: tmpDir });
    expect(config.servers.python?.command).toBe("pylsp");
    expect(config.servers.python?.fileTypes).toContain("py");

    fs.rmSync(tmpDir, { recursive: true });
  });

  it("project overrides take precedence over global for same key", () => {
    const tmpDir = makeTmpDir();

    fs.mkdirSync(path.join(tmpDir, ".pi", "agent", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "agent", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            typescript: { command: "global-ts-lsp", args: ["--global"] },
          },
        },
      }),
    );

    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            typescript: { command: "project-ts-lsp" },
          },
        },
      }),
    );

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true), homeDir: tmpDir });
    expect(config.servers.typescript?.command).toBe("project-ts-lsp");
    // args was not overridden by project, so it should come from global
    expect(config.servers.typescript?.args).toEqual(["--global"]);

    fs.rmSync(tmpDir, { recursive: true });
  });

  it("project config can re-enable a server disabled globally", () => {
    const tmpDir = makeTmpDir();

    fs.mkdirSync(path.join(tmpDir, ".pi", "agent", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "agent", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            typescript: { enabled: false },
          },
        },
      }),
    );

    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            typescript: { enabled: true, command: "vtsls" },
          },
        },
      }),
    );

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true), homeDir: tmpDir });
    expect(config.servers.typescript).toBeDefined();
    expect(config.servers.typescript?.command).toBe("vtsls");

    fs.rmSync(tmpDir, { recursive: true });
  });

  it("removes disabled servers", () => {
    const tmpDir = makeTmpDir();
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

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true) });
    expect(config.servers.typescript).toBeUndefined();
    expect(config.servers.python).toBeDefined();

    fs.rmSync(tmpDir, { recursive: true });
  });

  it("replaces inherited server settings as one JSON object", () => {
    const tmpDir = makeTmpDir();
    const homeDir = makeTmpDir();
    fs.mkdirSync(path.join(homeDir, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".pi/agent/supi/config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            typescript: {
              settings: { typescript: { strict: true }, inherited: true },
              initializationOptions: { from: "global" },
            },
          },
        },
      }),
    );
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            typescript: {
              settings: { typescript: { analysis: { typeCheckingMode: "strict" } } },
              initializationOptions: { from: "project" },
            },
          },
        },
      }),
    );

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true), homeDir });
    expect(config.servers.typescript?.settings).toEqual({
      typescript: { analysis: { typeCheckingMode: "strict" } },
    });
    expect(config.servers.typescript?.initializationOptions).toEqual({ from: "project" });
    fs.rmSync(tmpDir, { recursive: true });
    fs.rmSync(homeDir, { recursive: true });
  });

  it("accepts an explicit empty settings object to clear inheritance", () => {
    const tmpDir = makeTmpDir();
    const homeDir = makeTmpDir();
    fs.mkdirSync(path.join(homeDir, ".pi/agent/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".pi/agent/supi/config.json"),
      JSON.stringify({
        lsp: { servers: { typescript: { settings: { python: { analysis: {} } } } } },
      }),
    );
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({ lsp: { servers: { typescript: { settings: {} } } } }),
    );

    expect(
      loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true), homeDir }).servers.typescript
        ?.settings,
    ).toEqual({});
    fs.rmSync(tmpDir, { recursive: true });
    fs.rmSync(homeDir, { recursive: true });
  });

  it("ignores a non-object server settings value", () => {
    const tmpDir = makeTmpDir();
    fs.mkdirSync(path.join(tmpDir, ".pi/supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi/supi/config.json"),
      JSON.stringify({ lsp: { servers: { typescript: { settings: [] } } } }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true) });

    expect(config.servers.typescript?.settings).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("settings"));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it("accepts custom servers without root markers", () => {
    const tmpDir = makeTmpDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            custom: {
              command: "custom-lsp",
              args: ["--stdio"],
              fileTypes: ["custom"],
              env: { CUSTOM_LSP_LOG: "debug" },
              initializationOptions: { mode: "project" },
            },
          },
        },
      }),
    );

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true) });
    expect(config.servers.custom).toEqual({
      command: "custom-lsp",
      args: ["--stdio"],
      fileTypes: ["custom"],
      rootMarkers: [],
      env: { CUSTOM_LSP_LOG: "debug" },
      initializationOptions: { mode: "project" },
    });
    expect(getServerForFile(config, "src/example.custom")?.[0]).toBe("custom");

    fs.rmSync(tmpDir, { recursive: true });
  });

  it("rejects incomplete custom servers", () => {
    const tmpDir = makeTmpDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            zig: { command: "zls" },
          },
        },
      }),
    );

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true) });
    expect(config.servers.zig).toBeUndefined();

    fs.rmSync(tmpDir, { recursive: true });
  });

  it("per-language enabled: false still removes that server from merged config", () => {
    const tmpDir = makeTmpDir();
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

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true) });
    expect(config.servers.typescript).toBeUndefined();
    expect(config.servers.python).toBeDefined();

    fs.rmSync(tmpDir, { recursive: true });
  });

  it("project re-enable overrides global per-language disable", () => {
    const tmpDir = makeTmpDir();

    fs.mkdirSync(path.join(tmpDir, ".pi", "agent", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "agent", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            typescript: { enabled: false },
          },
        },
      }),
    );

    // Project explicitly re-enables
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            typescript: { enabled: true, command: "vtsls" },
          },
        },
      }),
    );

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true), homeDir: tmpDir });
    expect(config.servers.typescript).toBeDefined();
    expect(config.servers.typescript?.command).toBe("vtsls");

    fs.rmSync(tmpDir, { recursive: true });
  });

  it("ignores legacy .pi-lsp.json", () => {
    const tmpDir = makeTmpDir();
    fs.writeFileSync(
      path.join(tmpDir, ".pi-lsp.json"),
      JSON.stringify({
        servers: {
          "legacy-server": { command: "legacy", fileTypes: ["legacy"], rootMarkers: ["legacy"] },
        },
      }),
    );

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true) });
    expect(config.servers["legacy-server"]).toBeUndefined();

    fs.rmSync(tmpDir, { recursive: true });
  });

  it("keeps the clangd route when project file associations are present", () => {
    const tmpDir = makeTmpDir();
    const homeDir = makeTmpDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        "code-intelligence": {
          fileAssociations: [{ pattern: "**/*.h", language: "cpp" }],
        },
      }),
    );

    const config = loadConfig(tmpDir, { homeDir, trust: fixedSupiProjectTrust(true) });

    expect(config.servers.c?.command).toBe("clangd");
    expect(getServerForFile(config, "include/api.h")?.[0]).toBe("c");
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  it("resolves cpp alias to c when overriding", () => {
    const tmpDir = makeTmpDir();
    fs.mkdirSync(path.join(tmpDir, ".pi", "supi"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pi", "supi", "config.json"),
      JSON.stringify({
        lsp: {
          servers: {
            cpp: { command: "custom-clangd" },
          },
        },
      }),
    );

    const config = loadConfig(tmpDir, { trust: fixedSupiProjectTrust(true) });
    expect(config.servers.c?.command).toBe("custom-clangd");
    expect(config.servers.cpp).toBeUndefined();

    fs.rmSync(tmpDir, { recursive: true });
  });
});

describe("getServerForFile", () => {
  const config = loadConfig(os.tmpdir(), { trust: fixedSupiProjectTrust(true) });

  it.each([
    ["src/index.ts", "typescript"],
    ["app.tsx", "typescript"],
    ["main.js", "typescript"],
    ["lib.py", "python"],
    ["main.rs", "rust"],
    ["main.go", "go"],
    ["app.c", "c"],
    ["app.cpp", "c"],
    ["app.rb", "ruby"],
    ["App.java", "java"],
    ["App.kt", "kotlin"],
    ["paper.tex", "latex"],
    ["references.bib", "latex"],
  ])("maps %s to %s", (file, serverName) => {
    const result = getServerForFile(config, file);
    expect(result).not.toBeNull();
    expect(result?.[0]).toBe(serverName);
  });

  it("returns null for unknown extensions", () => {
    expect(getServerForFile(config, "readme.txt")).toBeNull();
  });

  it("returns null for files without extension", () => {
    expect(getServerForFile(config, "Makefile")).toBeNull();
  });
});
