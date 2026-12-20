import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value)}\n`);
}

export function writePiShim(directory: string, script: string): string {
  mkdirSync(directory, { recursive: true });
  if (process.platform === "win32") {
    const path = join(directory, "pi.cmd");
    writeFileSync(path, `@"${process.execPath}" "${script}" %*\r\n`);
    return path;
  }
  const path = join(directory, "pi");
  writeFileSync(
    path,
    `#!/usr/bin/env node\nimport ${JSON.stringify(pathToFileURL(script).href)};\n`,
  );
  chmodSync(path, 0o755);
  return path;
}

/** Wait for the process to be ready for cancellation, not just for it to start. */
export async function waitForFile(path: string, exit: Promise<string>): Promise<void> {
  const controller = new AbortController();
  const deadline = performance.now() + 5_000;
  async function poll() {
    while (!existsSync(path)) {
      if (performance.now() >= deadline)
        throw new Error(`Fixture did not create ${path} within 5s`);
      await delay(10, undefined, { signal: controller.signal });
    }
  }
  try {
    const status = await Promise.race([poll(), exit]);
    if (status !== undefined)
      throw new Error(`Fixture exited before readiness at ${path}: ${status}`);
  } finally {
    controller.abort();
  }
}

export function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "supi-installer-")));
  const project = join(root, "project space ü");
  const agentDir = join(root, "agent");
  mkdirSync(project);
  writeJson(join(agentDir, "trust.json"), { [root]: true });
  return { root, project, agentDir };
}
