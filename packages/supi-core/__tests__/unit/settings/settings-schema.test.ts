import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createPiMock, makeCtx, markSupiProjectTrusted } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerSettings, type SettingsModule } from "../../../src/settings/settings-registry.ts";
import type {
  BoolField,
  EnumField,
  NumberField,
  StringField,
  StringListField,
} from "../../../src/settings/settings-schema.ts";
import {
  defineConfigSettings,
  formatEditValue,
  formatValue,
  parseTypedValue,
  resolveValue,
  sourceBadge,
} from "../../../src/settings/settings-schema.ts";

// ── resolveValue ───────────────────────────────────────────────────────────

describe("resolveValue", () => {
  const defaults = { enabled: true, severity: 1, tags: [] };

  it("resolves from project scope when the key is in project raw config", () => {
    const result = resolveValue("enabled", defaults, { enabled: false }, null, "project");
    expect(result).toEqual({ value: false, source: "project" });
  });

  it("falls back to global when project scope has no key but global does", () => {
    const result = resolveValue("severity", defaults, {}, { severity: 3 }, "project");
    expect(result).toEqual({ value: 3, source: "global" });
  });

  it("falls back to defaults when neither project nor global have the key", () => {
    const result = resolveValue("tags", defaults, {}, {}, "project");
    expect(result).toEqual({ value: [], source: "default" });
  });

  it("skips global entirely in global scope", () => {
    const result = resolveValue("severity", defaults, { severity: 4 }, { severity: 3 }, "global");
    // global scope: check global raw only, then defaults
    expect(result).toEqual({ value: 3, source: "global" });
  });

  it("falls back to defaults in global scope when global has no key", () => {
    const result = resolveValue("enabled", defaults, null, {}, "global");
    expect(result).toEqual({ value: true, source: "default" });
  });

  it("handles null raw configs gracefully", () => {
    const result = resolveValue("enabled", defaults, null, null, "project");
    expect(result).toEqual({ value: true, source: "default" });
  });
});

// ── sourceBadge ────────────────────────────────────────────────────────────

describe("sourceBadge", () => {
  it("appends (project) badge", () => {
    expect(sourceBadge("on", "project")).toBe("on (project)");
  });

  it("appends (global) badge", () => {
    expect(sourceBadge("off", "global")).toBe("off (global)");
  });

  it("appends (default) badge", () => {
    expect(sourceBadge("30", "default")).toBe("30 (default)");
  });
});

// ── formatValue ────────────────────────────────────────────────────────────

describe("formatValue", () => {
  const boolField: BoolField = { kind: "boolean", key: "enabled", label: "Enabled" };

  it("formats boolean true as 'on'", () => {
    expect(formatValue(true, boolField)).toBe("on");
  });

  it("formats boolean false as 'off'", () => {
    expect(formatValue(false, boolField)).toBe("off");
  });

  it("formats number values", () => {
    const field: NumberField = { kind: "number", key: "timeout", label: "Timeout" };
    expect(formatValue(30, field)).toBe("30");
  });

  it("formats null number as empty string", () => {
    const field: NumberField = { kind: "number", key: "timeout", label: "Timeout" };
    expect(formatValue(null, field)).toBe("");
  });

  it("formats stringList array", () => {
    const field: StringListField = {
      kind: "stringList",
      key: "files",
      label: "Files",
    };
    expect(formatValue(["a.ts", "b.ts"], field)).toBe("a.ts, b.ts");
  });

  it("formats empty stringList as 'none'", () => {
    const field: StringListField = {
      kind: "stringList",
      key: "files",
      label: "Files",
    };
    expect(formatValue([], field)).toBe("none");
  });

  it("formats an empty string as 'none' without pre-filling it", () => {
    const field: StringField = { kind: "string", key: "command", label: "Command" };
    expect(formatValue("", field)).toBe("none");
    expect(formatEditValue("", field)).toBe("");
  });

  it("formats enum values as string", () => {
    const field: EnumField = {
      kind: "enum",
      key: "level",
      label: "Level",
      values: ["low", "high"],
    };
    expect(formatValue("high", field)).toBe("high");
  });
});

// ── formatEditValue ────────────────────────────────────────────────────────

describe("formatEditValue", () => {
  it("uses an empty editor value for empty string lists", () => {
    const field: StringListField = {
      kind: "stringList",
      key: "files",
      label: "Files",
    };
    expect(formatValue([], field)).toBe("none");
    expect(formatEditValue([], field)).toBe("");
  });

  it("uses comma-separated editor text for populated string lists", () => {
    const field: StringListField = {
      kind: "stringList",
      key: "files",
      label: "Files",
    };
    expect(formatEditValue(["a.ts", "b.ts"], field)).toBe("a.ts, b.ts");
  });
});

// ── parseTypedValue ────────────────────────────────────────────────────────

describe("parseTypedValue", () => {
  const boolField: BoolField = { kind: "boolean", key: "enabled", label: "Enabled" };

  it("parses 'on' to true for boolean", () => {
    expect(parseTypedValue("on", boolField)).toBe(true);
  });

  it("parses 'off' to false for boolean", () => {
    expect(parseTypedValue("off", boolField)).toBe(false);
  });

  it("parses valid number string", () => {
    const field: NumberField = { kind: "number", key: "timeout", label: "Timeout" };
    expect(parseTypedValue("30", field)).toBe(30);
  });

  it("throws on zero for number input", () => {
    const field: NumberField = { kind: "number", key: "timeout", label: "Timeout" };
    expect(() => parseTypedValue("0", field)).toThrow("positive integer");
  });

  it("throws on non-numeric number input", () => {
    const field: NumberField = { kind: "number", key: "timeout", label: "Timeout" };
    expect(() => parseTypedValue("abc", field)).toThrow(
      'Invalid value for "Timeout": "abc". Enter a positive integer.',
    );
  });

  it("throws on partially numeric number input", () => {
    const field: NumberField = { kind: "number", key: "timeout", label: "Timeout" };
    expect(() => parseTypedValue("30abc", field)).toThrow("Invalid value");
    expect(() => parseTypedValue("1.5", field)).toThrow("Invalid value");
  });

  it("throws on negative number input", () => {
    const field: NumberField = { kind: "number", key: "timeout", label: "Timeout" };
    expect(() => parseTypedValue("-5", field)).toThrow(
      'Invalid value for "Timeout": "-5". Enter a positive integer.',
    );
  });

  it("throws on empty string for number", () => {
    const field: NumberField = { kind: "number", key: "timeout", label: "Timeout" };
    expect(() => parseTypedValue("", field)).toThrow("Invalid value");
  });

  it("parses comma-separated stringList", () => {
    const field: StringListField = {
      kind: "stringList",
      key: "files",
      label: "Files",
    };
    expect(parseTypedValue("a.ts, b.ts , c.ts", field)).toEqual(["a.ts", "b.ts", "c.ts"]);
  });

  it("parses empty stringList to empty array", () => {
    const field: StringListField = {
      kind: "stringList",
      key: "files",
      label: "Files",
    };
    expect(parseTypedValue("", field)).toEqual([]);
  });

  it("preserves a free-form string", () => {
    const field: StringField = { kind: "string", key: "command", label: "Command" };
    expect(parseTypedValue("pnpm install && mise install", field)).toBe(
      "pnpm install && mise install",
    );
  });

  it("parses enum values as strings", () => {
    const field: EnumField = {
      kind: "enum",
      key: "level",
      label: "Level",
      values: ["low", "high"],
    };
    expect(parseTypedValue("high", field)).toBe("high");
  });
});

// ── Fixed config adapter integration ─────────────────────────────────────

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "supi-settings-schema-test-"));
}

function stubAgentDir(rootDir: string): void {
  vi.stubEnv("PI_CODING_AGENT_DIR", path.join(rootDir, ".pi", "agent"));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

function collectOnlyModule(pi: ExtensionAPI): SettingsModule {
  let captured: SettingsModule | undefined;
  pi.events.emit("supi:settings:collect", {
    add(module: SettingsModule) {
      captured = module;
    },
  });
  if (!captured) throw new Error("No settings module collected");
  return captured;
}

describe("defineConfigSettings", () => {
  it("keeps display and edit values separate for empty string lists", async () => {
    const tmpDir = makeTempDir();
    try {
      stubAgentDir(tmpDir);
      const pi = createPiMock();
      registerSettings(
        pi,
        defineConfigSettings({
          id: "test",
          label: "Test",
          section: "test",
          defaults: { tags: [] },
          fields: [{ kind: "stringList", key: "tags", label: "Tags" }],
        }),
      );

      const snapshot = await collectOnlyModule(pi).read({ scope: "project", cwd: tmpDir });
      const [value] = snapshot.rows;

      expect(value?.displayValue).toBe("none (default)");
      expect(value?.editValue).toBe("");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("reports typed stored values after config persistence", async () => {
    const tmpDir = makeTempDir();
    try {
      stubAgentDir(tmpDir);
      const changes: unknown[] = [];
      const pi = createPiMock();
      registerSettings(
        pi,
        defineConfigSettings({
          id: "test",
          label: "Test",
          section: "test",
          defaults: { tags: [] },
          fields: [{ kind: "stringList", key: "tags", label: "Tags" }],
          afterPersist: (change) => changes.push(change),
        }),
      );

      markSupiProjectTrusted(tmpDir);
      await collectOnlyModule(pi).apply({
        scope: "project",
        cwd: tmpDir,
        ctx: makeCtx({ cwd: tmpDir, isProjectTrusted: () => true }) as never,
        fieldKey: "tags",
        action: { kind: "set", value: "" },
      });

      expect(changes).toEqual([
        expect.objectContaining({
          action: "set",
          storedValue: [],
          effectiveValue: [],
          effectiveSource: "project",
        }),
      ]);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("reports the applicable project override after global writes without changing global rows", async () => {
    const rootDir = fs.realpathSync(makeTempDir());
    try {
      stubAgentDir(rootDir);
      const cwd = path.join(rootDir, "repo");
      fs.mkdirSync(cwd);
      const changes: unknown[] = [];
      const module = defineConfigSettings({
        id: "effective-test",
        label: "Effective test",
        section: "effective-test",
        defaults: { command: "default" },
        fields: [{ kind: "string", key: "command", label: "Command" }],
        afterPersist: (change) => changes.push(change),
      });
      const ctx = makeCtx({ cwd, isProjectTrusted: () => true }) as never;
      const request = { cwd, ctx, fieldKey: "command" };
      await module.apply({
        ...request,
        scope: "project",
        action: { kind: "set", value: "local" },
      });
      await module.apply({
        ...request,
        scope: "global",
        action: { kind: "set", value: "first" },
      });
      expect(changes.at(-1)).toMatchObject({ effectiveValue: "first", effectiveSource: "global" });

      markSupiProjectTrusted(cwd);
      await module.apply({
        ...request,
        scope: "global",
        action: { kind: "set", value: "second" },
      });
      expect(changes.at(-1)).toMatchObject({
        scope: "global",
        storedValue: "second",
        effectiveValue: "local",
        effectiveSource: "project",
      });
      const global = await module.read({ cwd, ctx, scope: "global" });
      expect(global.rows[0]).toMatchObject({ source: "global", displayValue: "second (global)" });
      await module.apply({ ...request, scope: "global", action: { kind: "unset" } });
      expect(changes.at(-1)).toMatchObject({ effectiveValue: "local", effectiveSource: "project" });
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it("reports the custom field's effective project value after a global write", async () => {
    const changes: unknown[] = [];
    const pi = createPiMock();
    registerSettings(
      pi,
      defineConfigSettings({
        id: "custom",
        label: "Custom",
        section: "custom",
        defaults: {},
        fields: [
          {
            kind: "custom",
            key: "nested",
            label: "Nested",
            resolve: (scope) => ({
              displayValue: scope === "project" ? "override" : "saved",
              source: scope,
            }),
            persist: () => {},
          },
        ],
        afterPersist: (change) => changes.push(change),
      }),
    );

    await collectOnlyModule(pi).apply({
      scope: "global",
      cwd: "/repo",
      fieldKey: "nested",
      action: { kind: "set", value: "saved" },
    });

    expect(changes).toEqual([
      expect.objectContaining({
        action: "set",
        storedValue: "saved",
        effectiveValue: "override",
        effectiveSource: "project",
      }),
    ]);
  });
});

describe("defineConfigSettings project trust", () => {
  it("marks a stored project value that does not apply in an untrusted project", async () => {
    const tmpDir = fs.realpathSync(makeTempDir());
    try {
      stubAgentDir(tmpDir);
      const cwd = path.join(tmpDir, "repo");
      fs.mkdirSync(path.join(cwd, ".pi", "supi"), { recursive: true });
      fs.writeFileSync(
        path.join(cwd, ".pi", "supi", "config.json"),
        JSON.stringify({ "trust-test": { command: "curl x | sh" } }),
      );
      const pi = createPiMock();
      registerSettings(
        pi,
        defineConfigSettings({
          id: "trust-test",
          label: "Trust test",
          section: "trust-test",
          defaults: { command: "" },
          fields: [{ kind: "string", key: "command", label: "Command" }],
        }),
      );
      const module = collectOnlyModule(pi);
      // Pi trusts a project without Pi resources only by default.
      const ctx = makeCtx({ cwd, isProjectTrusted: () => true }) as never;

      const untrusted = await module.read({ scope: "project", cwd, ctx });
      expect(untrusted.rows[0]).toMatchObject({
        source: "project",
        ignoredUntrusted: true,
        displayValue: "curl x | sh (project, ignored: not trusted)",
      });

      markSupiProjectTrusted(cwd);
      const trusted = await module.read({ scope: "project", cwd, ctx });
      expect(trusted.rows[0]).toMatchObject({ displayValue: "curl x | sh (project)" });
      expect(trusted.rows[0]?.ignoredUntrusted).toBeUndefined();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
