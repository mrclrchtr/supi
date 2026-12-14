import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type SettingsModule, SUPI_SETTINGS_COLLECT_EVENT } from "@mrclrchtr/supi-core/settings";
import { createPiMock, makeCtx } from "@mrclrchtr/supi-test-utils";
import { expect, it, vi } from "vitest";
import input from "../../src/input.ts";

type Factory = NonNullable<ReturnType<ExtensionContext["ui"]["getEditorComponent"]>>;

it("opts into a standalone frame and respects an existing editor on startup", async ({
  onTestFinished,
}) => {
  const cwd = mkdtempSync(join(tmpdir(), "supi-input-"));
  onTestFinished(() => {
    rmSync(cwd, { recursive: true, force: true });
  });
  const pi = createPiMock();
  input(pi, cwd);
  let settings: SettingsModule | undefined;
  pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, {
    add(module: SettingsModule) {
      settings = module;
    },
  });
  if (!settings) throw new Error("Missing input settings");

  const ctx = makeCtx({ cwd, mode: "tui" });
  let editor: ReturnType<Factory> | undefined;
  const setEditorComponent = vi.fn((factory: Factory) => {
    editor = factory(
      { terminal: { rows: 40 }, requestRender: vi.fn() } as never,
      { borderColor: (text: string) => text } as never,
      {} as never,
    );
  });
  Object.assign(ctx.ui, { getEditorComponent: () => undefined, setEditorComponent });
  await pi.emit("session_start", {}, ctx);
  expect(setEditorComponent).not.toHaveBeenCalled();

  const module = settings;
  const toggle = (enabled: boolean) =>
    module.apply({
      scope: "project",
      cwd,
      fieldKey: "frame",
      action: { kind: "set", value: enabled ? "on" : "off" },
    });
  await toggle(true);
  if (!editor) throw new Error("Missing standalone editor");
  expect(editor.render(40).join("\n")).toContain("π");
  await module.apply({
    scope: "global",
    cwd,
    fieldKey: "frame",
    action: { kind: "set", value: "off" },
  });
  expect(editor.render(40).join("\n")).toContain("π");
  editor.setText("draft");
  await toggle(false);
  expect(editor.render(40).join("\n")).not.toContain("π");
  expect(editor.getText()).toBe("draft");

  await toggle(true);
  await pi.emit("session_shutdown", {}, ctx);
  Object.assign(ctx.ui, { getEditorComponent: () => setEditorComponent.mock.calls[0][0] });
  await pi.emit("session_start", {}, ctx);
  expect(setEditorComponent).toHaveBeenCalledTimes(2);
  expect(editor.render(40).join("\n")).toContain("π");
  expect(editor.getText()).toBe("");

  await pi.emit("session_shutdown", {}, ctx);
  Object.assign(ctx.ui, { getEditorComponent: () => () => editor });
  setEditorComponent.mockClear();
  await pi.emit("session_start", {}, ctx);
  await toggle(false);
  expect(setEditorComponent).not.toHaveBeenCalled();
});
