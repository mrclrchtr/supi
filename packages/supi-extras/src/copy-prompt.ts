/**
 * Copy-prompt extension for pi.
 *
 * Provides `Alt+C` (Option+C) to copy the current editor text to the system
 * clipboard, with a visual notification on success or failure.
 */
import { copyToClipboard, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Register the Alt+C copy-prompt shortcut. */
export default function copyPrompt(pi: ExtensionAPI) {
  pi.registerShortcut("alt+c", {
    description: "Copy current editor text to clipboard",
    handler: async (ctx) => {
      const text = ctx.ui.getEditorText();
      if (!text.trim()) {
        ctx.ui.notify("Editor is empty — nothing to copy", "warning");
        return;
      }

      try {
        await copyToClipboard(text);
      } catch (error) {
        ctx.ui.notify(
          `Failed to copy to clipboard: ${error instanceof Error ? error.message : String(error)}`,
          "error",
        );
        return;
      }
      ctx.ui.notify("Copied to clipboard", "info");
    },
  });
}
