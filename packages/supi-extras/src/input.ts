import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  defineSupiConfigSection,
  loadSupiConfig,
  UNTRUSTED_SUPI_PROJECT,
} from "@mrclrchtr/supi-core/config";
import { applyInputFrame, InputEditor, seedInputHistory } from "@mrclrchtr/supi-core/input";
import { defineConfigSettings, registerSettings } from "@mrclrchtr/supi-core/settings";

const defaults = { frame: false };
const inputConfig = defineSupiConfigSection({
  section: "input",
  defaults,
  trustExemptKeys: ["frame"],
});

/** Prefer the suggestion editor. Install a standalone editor only when Pi's slot is free. */
export default function input(pi: ExtensionAPI): void {
  let context: ExtensionContext | undefined;
  let standalone: InputEditor | undefined;

  function apply(enabled: boolean): void {
    const ctx = context;
    if (!ctx || applyInputFrame(pi, enabled)) return;
    if (standalone) {
      standalone.setInputFrame(enabled);
      return;
    }
    if (!enabled || ctx.ui.getEditorComponent()) return;

    ctx.ui.setEditorComponent((tui, theme, keybindings) => {
      // Pi reuses the factory for embedded editors after creating the main one.
      if (standalone) return new InputEditor(tui, theme, keybindings, {});
      standalone = new InputEditor(tui, theme, keybindings, {
        inputFrame: true,
        renderPrompt: () => ctx.ui.theme.bold(ctx.ui.theme.fg("accent", "π")),
      });
      seedInputHistory(standalone, ctx);
      return standalone;
    });
  }

  registerSettings(
    pi,
    defineConfigSettings({
      id: "input",
      label: "Input",
      section: "input",
      defaults,
      fields: [
        {
          kind: "boolean",
          key: "frame",
          label: "Frame",
          description: "Show a rounded frame and colored π prompt in the main editor.",
        },
      ],
      afterPersist: (change) => apply(change.effectiveValue === true),
    }),
  );

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    context = ctx;
    standalone = undefined;
    apply(loadSupiConfig(inputConfig, ctx.cwd, UNTRUSTED_SUPI_PROJECT).frame === true);
  });
  pi.on("session_shutdown", () => {
    context = undefined;
    standalone = undefined;
  });
}
