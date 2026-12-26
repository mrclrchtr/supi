import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readStoredSupiConfigSection, writeSupiConfig } from "@mrclrchtr/supi-core/config";
import {
  createSettingsContributionCollector,
  SUPI_SETTINGS_COLLECT_EVENT,
} from "@mrclrchtr/supi-core/settings";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { registerReviewSettings } from "../../src/config.ts";

let cwd: string;
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(cwd, { force: true, recursive: true });
});

function editor() {
  cwd = mkdtempSync(join(tmpdir(), "review-profile-settings-"));
  vi.stubEnv("PI_CODING_AGENT_DIR", join(cwd, "agent"));
  const pi = createPiMock();
  registerReviewSettings(pi);
  const collector = createSettingsContributionCollector();
  pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, collector);
  const settings = collector.result().modules.find((m) => m.id === "review");
  if (!settings) throw new Error("Review settings missing");
  const request = { cwd, scope: "project" as const };
  return { settings, request };
}

it.each([
  ["additionalReviewers", [{ model: "p/a" }], []],
  ["profileModels", { states: "p/a" }, {}],
] as const)(
  "clears inherited %s only in the project until inheritance is restored",
  async (key, initial, empty) => {
    const { settings, request } = editor();
    const global = { section: "review", cwd, scope: "global" as const };
    writeSupiConfig(global, { [key]: initial });
    const clearKey = `${key}.clear`;
    const hasClear = async (scope: "project" | "global") =>
      (await settings.read({ cwd, scope })).rows.some((row) => row.field.key === clearKey);
    expect(await hasClear("global")).toBe(false);
    expect(await hasClear("project")).toBe(true);
    await settings.apply({ ...request, fieldKey: clearKey, action: { kind: "unset" } });
    expect(readStoredSupiConfigSection("review", cwd, request)?.[key]).toEqual(empty);
    expect(readStoredSupiConfigSection("review", cwd, global)?.[key]).toEqual(initial);
    expect(await hasClear("project")).toBe(false);
    await settings.apply({ ...request, fieldKey: key, action: { kind: "unset" } });
    expect(await hasClear("project")).toBe(true);
  },
);

it("copies the slot list on first project edit and resets even an empty project list", async () => {
  const { settings, request } = editor();
  const global = { section: "review", cwd, scope: "global" as const };
  writeSupiConfig(global, { additionalReviewers: [{ model: "p/a" }, { model: "p/b" }] });
  const globalRows = (await settings.read(global)).rows;
  const add = globalRows.findIndex((row) => row.field.key === "additionalReviewers.add");
  expect(globalRows[add + 1]).toMatchObject({
    field: { label: "Reset reviewer list" },
    displayValue: "Reset…",
  });
  expect(
    (await settings.read(request)).rows.some((row) => row.field.key === "additionalReviewers"),
  ).toBe(false);
  const stored = () => readStoredSupiConfigSection("review", cwd, request)?.additionalReviewers;
  const disable = (slot: number) =>
    settings.apply({
      ...request,
      fieldKey: `additionalReviewers.${slot}.model`,
      action: { kind: "set", value: "disabled" },
    });
  await disable(1);
  expect(stored()).toEqual([{ model: "disabled" }, { model: "p/b" }]);
  writeSupiConfig(global, { additionalReviewers: [{ model: "p/new" }] });
  await disable(2);
  expect(stored()).toEqual([]);
  const rows = (await settings.read(request)).rows;
  expect(rows.find((row) => row.field.key === "additionalReviewers")).toMatchObject({
    source: "project",
    field: { label: "Inherit global list" },
    ignoredUntrusted: true,
  });
  await settings.apply({ ...request, fieldKey: "additionalReviewers", action: { kind: "unset" } });
  expect(stored()).toBeUndefined();
  expect(
    (await settings.read(request)).rows.find(
      (row) => row.field.key === "additionalReviewers.1.model",
    )?.editValue,
  ).toBe("p/new");
});

it("copies the complete profile map, distinguishes current from inherit, and resets the project map together", async () => {
  const { settings, request } = editor();
  const stored = () => readStoredSupiConfigSection("review", cwd, request)?.profileModels;
  writeSupiConfig(
    { section: "review", cwd, scope: "global" },
    {
      agentModel: "other/base",
      profileModels: { states: "other/states", custom: "other/custom" },
    },
  );
  const set = (key: string, value: string) =>
    settings.apply({ ...request, fieldKey: key, action: { kind: "set", value } });
  const rows = (await settings.read(request)).rows;
  expect(rows.find((row) => row.field.key === "profileModels.states.model")?.field).toMatchObject({
    kind: "modelPicker",
    includeDisabled: false,
  });
  await set("profileModels.states.thinkingLevel", "high");
  expect(stored()).toEqual({
    states: { model: "other/states", thinkingLevel: "high" },
    custom: "other/custom",
  });
  await set("profileModels.states.model", "current");
  expect(stored()).toMatchObject({ states: { model: "current" } });
  await set("profileModels.states.model", "inherit");
  expect(stored()).toEqual({ states: { thinkingLevel: "high" }, custom: "other/custom" });
  const changed = (await settings.read(request)).rows;
  expect(
    changed.find((row) => row.field.key === "profileModels.states.model")?.ignoredUntrusted,
  ).toBe(true);
  expect(changed.find((row) => row.field.key === "profileModels")?.field.label).toBe(
    "Inherit global profile models",
  );
  await settings.apply({ ...request, fieldKey: "profileModels", action: { kind: "unset" } });
  expect(stored()).toBeUndefined();
  expect(
    (await settings.read(request)).rows.find(
      (row) => row.field.key === "profileModels.states.model",
    )?.editValue,
  ).toBe("other/states");
});
