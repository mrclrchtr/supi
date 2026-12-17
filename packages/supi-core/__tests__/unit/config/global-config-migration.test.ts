import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifySupiGlobalConfigMigration } from "../../../src/config/global-config-migration.ts";

type MigrationContext = Parameters<typeof notifySupiGlobalConfigMigration>[0];

let root: string;
let oldConfigPath: string;
let activeConfigPath: string;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-config-migration-")));
  oldConfigPath = path.join(root, "default-agent", "supi", "config.json");
  activeConfigPath = path.join(root, "active-agent", "supi", "config.json");
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function writeFile(filePath: string, content = '{"supi":{}}\n'): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

function runNotify(
  oldPath = oldConfigPath,
  activePath = activeConfigPath,
  overrides: Record<string, unknown> = {},
) {
  const base = makeCtx({ mode: "tui", hasUI: true, ...overrides });
  notifySupiGlobalConfigMigration(base as unknown as MigrationContext, oldPath, activePath);
  return vi.mocked(base.ui.notify);
}

describe("notifySupiGlobalConfigMigration", () => {
  it("warns with both quoted paths and actionable advice without touching files", () => {
    const content = "not json\n";
    writeFile(oldConfigPath, content);

    const notify = runNotify();

    expect(notify).toHaveBeenCalledOnce();
    const [rawMessage, level] = notify.mock.calls[0] ?? [];
    const message = String(rawMessage);
    expect(level).toBe("warning");
    expect(message).toContain(`"${oldConfigPath}"`);
    expect(message).toContain(`"${activeConfigPath}"`);
    expect(message.split(oldConfigPath)).toHaveLength(2);
    expect(message.split(activeConfigPath)).toHaveLength(2);
    expect(message).toMatch(/review/i);
    expect(message).toMatch(/copy.*manually/i);
    expect(message).toContain("/reload");
    expect(message).toMatch(/fresh/i);
    expect(fs.readFileSync(oldConfigPath, "utf-8")).toBe(content);
    expect(fs.existsSync(activeConfigPath)).toBe(false);
  });

  it.runIf(process.platform !== "win32")("follows a legacy symlink only to a regular file", () => {
    const target = path.join(root, "real-default-config.json");
    writeFile(target);
    fs.mkdirSync(path.dirname(oldConfigPath), { recursive: true });
    fs.symlinkSync(target, oldConfigPath);

    expect(runNotify()).toHaveBeenCalledOnce();

    fs.unlinkSync(oldConfigPath);
    fs.symlinkSync(path.join(root, "missing.json"), oldConfigPath);
    expect(runNotify()).not.toHaveBeenCalled();
  });

  it("stays quiet when the legacy config is missing or a directory", () => {
    expect(runNotify()).not.toHaveBeenCalled();

    fs.mkdirSync(oldConfigPath, { recursive: true });
    expect(runNotify()).not.toHaveBeenCalled();
  });

  it("stays quiet when the legacy config or active path cannot be inspected", () => {
    const blocker = path.join(root, "blocker");
    fs.writeFileSync(blocker, "not a directory");

    expect(
      runNotify(path.join(blocker, "supi", "config.json"), activeConfigPath),
    ).not.toHaveBeenCalled();

    writeFile(oldConfigPath);
    expect(
      runNotify(oldConfigPath, path.join(blocker, "supi", "config.json")),
    ).not.toHaveBeenCalled();
  });

  it("stays quiet when the active config exists or is a directory", () => {
    writeFile(oldConfigPath);
    writeFile(activeConfigPath);
    expect(runNotify()).not.toHaveBeenCalled();

    fs.rmSync(activeConfigPath);
    fs.mkdirSync(activeConfigPath);
    expect(runNotify()).not.toHaveBeenCalled();
  });

  it.runIf(process.platform !== "win32")("treats a dangling active symlink as present", () => {
    writeFile(oldConfigPath);
    fs.mkdirSync(path.dirname(activeConfigPath), { recursive: true });
    fs.symlinkSync(path.join(root, "missing.json"), activeConfigPath);

    expect(runNotify()).not.toHaveBeenCalled();
  });

  it("stays quiet when legacy and active paths are the same file", () => {
    writeFile(oldConfigPath);

    expect(runNotify(oldConfigPath, oldConfigPath)).not.toHaveBeenCalled();
  });

  it.each([
    { mode: "print" as const, hasUI: false },
    { mode: "json" as const, hasUI: false },
    { mode: "rpc" as const, hasUI: true },
    { mode: "tui" as const, hasUI: false },
    { mode: undefined, hasUI: true },
  ])("does not warn with mode $mode and hasUI $hasUI", ({ mode, hasUI }) => {
    writeFile(oldConfigPath);

    expect(runNotify(oldConfigPath, activeConfigPath, { mode, hasUI })).not.toHaveBeenCalled();
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "warns for an unreadable legacy file without reading its content",
    () => {
      const content = '{"secret":true}\n';
      writeFile(oldConfigPath, content);
      fs.chmodSync(oldConfigPath, 0o000);
      try {
        expect(runNotify()).toHaveBeenCalledOnce();
      } finally {
        fs.chmodSync(oldConfigPath, 0o600);
      }

      expect(fs.readFileSync(oldConfigPath, "utf-8")).toBe(content);
    },
  );

  it.runIf(process.platform !== "win32")(
    "escapes terminal controls and bidi characters in both paths",
    () => {
      const weirdOld = path.join(root, "old-\x1b]0;title\x07-\u061c-\u202e-\u2028", "config.json");
      const weirdActive = path.join(root, "active-\x9b31m-\u2066-\u2029", "config.json");
      writeFile(weirdOld);

      const notify = runNotify(weirdOld, weirdActive);

      expect(notify).toHaveBeenCalledOnce();
      const message = String(notify.mock.calls[0]?.[0] ?? "");
      expect(message).not.toMatch(/[\p{Cc}\p{Cf}\p{Bidi_Control}\u2028\u2029]/u);
      expect(message).toContain("\\x1b]0;title\\x07");
      expect(message).toContain("\\u{61c}");
      expect(message).toContain("\\u{202e}");
      expect(message).toContain("\\u{2028}");
      expect(message).toContain("\\x9b31m");
      expect(message).toContain("\\u{2066}");
      expect(message).toContain("\\u{2029}");
    },
  );
});
