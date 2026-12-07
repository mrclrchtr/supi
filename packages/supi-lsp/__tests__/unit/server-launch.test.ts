import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fixedSupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { inspectServerLaunch, resolveServerLaunch } from "../../src/config/server-launch.ts";

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  tmpDirs.length = 0;
});

function makeDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-lsp-launch-")));
  tmpDirs.push(dir);
  return dir;
}

function installBin(dir: string, command: string): string {
  const bin = path.join(dir, "node_modules", ".bin", command);
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, "#!/bin/sh\n");
  fs.chmodSync(bin, 0o755);
  return bin;
}

function writeSupiConfig(file: string, servers: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ lsp: { servers } }));
}

function bashServer(cwd: string, homeDir: string) {
  const server = loadConfig(cwd, { trust: fixedSupiProjectTrust(true), homeDir }).servers.bash;
  if (!server) throw new Error("The built-in bash server is missing.");
  return server;
}

describe.skipIf(process.platform === "win32")("server launch", () => {
  it("resolves a built-in command from the nearest node_modules/.bin before PATH", () => {
    const workspace = makeDir();
    const homeDir = makeDir();
    const root = path.join(workspace, "packages", "scripts");
    fs.mkdirSync(root, { recursive: true });
    const server = bashServer(workspace, homeDir);

    expect(resolveServerLaunch("bash", server, root).command).toBe("bash-language-server");

    const hoisted = installBin(workspace, "bash-language-server");
    expect(resolveServerLaunch("bash", server, root)).toMatchObject({
      command: hoisted,
      args: ["start"],
    });
    expect(inspectServerLaunch("bash", server, root).command).toBe(hoisted);

    const nearest = installBin(root, "bash-language-server");
    expect(resolveServerLaunch("bash", server, root).command).toBe(nearest);
  });

  it("keeps a configured command for PATH lookup, also when another scope overrides the route", () => {
    const workspace = makeDir();
    const homeDir = makeDir();
    installBin(workspace, "bash-language-server");
    writeSupiConfig(path.join(homeDir, ".pi", "agent", "supi", "config.json"), {
      bash: { command: "bash-language-server" },
    });
    writeSupiConfig(path.join(workspace, ".pi", "supi", "config.json"), {
      bash: { env: { BASH_IDE_LOG_LEVEL: "info" } },
    });

    const server = bashServer(workspace, homeDir);

    expect(resolveServerLaunch("bash", server, workspace).command).toBe("bash-language-server");
    expect(inspectServerLaunch("bash", server, workspace).command).toBe("bash-language-server");
  });
});
