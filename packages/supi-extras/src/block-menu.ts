/**
 * Block Menu: a `⋯` control on closed code blocks in Pi's fullscreen chat that
 * opens an inline `copy` / `esc` menu.
 *
 * Pi has no extension hook for rendered code blocks, so `block-menu-patch.ts`
 * patches pi-tui's `Markdown`. When the patched internals do not match, the
 * feature turns itself off and warns once per process.
 */
import { copyToClipboard, type ExtensionAPI, VERSION } from "@earendil-works/pi-coding-agent";
import { matchesKey, type TUI, TuiAltScreen } from "@earendil-works/pi-tui";
import {
  BLOCK_MENU_DEFAULTS,
  loadBlockMenuConfig,
  registerBlockMenuSettings,
} from "./block-menu-config.ts";
import { probeMarkdownInternals } from "./block-menu-layout.ts";
import {
  BlockMenuController,
  installBlockMenuPatch,
  reportsPointerMotion,
  setBlockMenuController,
} from "./block-menu-patch.ts";

const WARNED_KEY = Symbol.for("supi.blockMenu.warned");
const PROBE_WIDGET = "supi-block-menu-probe";

type GlobalWithWarning = typeof globalThis & { [WARNED_KEY]?: true };

/** Register the Block Menu. */
export default function blockMenu(pi: ExtensionAPI): void {
  let enabled = BLOCK_MENU_DEFAULTS.enabled;
  let cwd: string | undefined;
  let tui: TUI | undefined;
  let unsubscribeInput: (() => void) | undefined;
  let notifyError: (message: string) => void = () => {};

  const controller = new BlockMenuController({
    copy: (text) => copyToClipboard(text),
    requestRender: () => tui?.requestRender(),
    notifyError: (message) => notifyError(message),
  });

  const apply = () => {
    const fullscreen = tui instanceof TuiAltScreen;
    controller.active = enabled && fullscreen;
    if (!controller.active) controller.closeMenu();
    tui?.requestRender();
  };

  registerBlockMenuSettings(pi, () => {
    if (cwd) enabled = loadBlockMenuConfig(cwd).enabled;
    apply();
  });

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    cwd = ctx.sessionManager.getCwd();
    enabled = loadBlockMenuConfig(cwd).enabled;

    const failure = probeMarkdownInternals();
    if (failure) {
      setBlockMenuController(undefined);
      const global = globalThis as GlobalWithWarning;
      if (enabled && !global[WARNED_KEY]) {
        global[WARNED_KEY] = true;
        ctx.ui.notify(
          `Block Menu is off: Pi ${VERSION} changed the Markdown internals it patches (${failure}). Turn it off under /supi-settings → Block Menu until SuPi is updated.`,
          "warning",
        );
      }
      return;
    }

    // Pi passes its TUI only to UI factories; a widget factory runs synchronously.
    ctx.ui.setWidget(
      PROBE_WIDGET,
      (instance) => {
        tui = instance;
        return { render: () => [], invalidate: () => {} };
      },
      { placement: "belowEditor" },
    );
    ctx.ui.setWidget(PROBE_WIDGET, undefined);

    controller.style = {
      open: (text) => ctx.ui.theme.fg("accent", text),
      item: (text) => ctx.ui.theme.bg("selectedBg", ctx.ui.theme.fg("accent", text)),
      muted: (text) => ctx.ui.theme.fg("dim", text),
      success: (text) => ctx.ui.theme.fg("success", text),
    };
    controller.alwaysVisible = !reportsPointerMotion();
    notifyError = (message) => ctx.ui.notify(message, "error");

    installBlockMenuPatch();
    setBlockMenuController(controller);

    unsubscribeInput?.();
    unsubscribeInput = ctx.ui.onTerminalInput((data) => {
      if (!controller.menuOpen || !matchesKey(data, "escape")) return undefined;
      controller.closeMenu();
      tui?.requestRender();
      return { consume: true };
    });
    apply();
  });

  pi.on("session_shutdown", () => {
    unsubscribeInput?.();
    unsubscribeInput = undefined;
    setBlockMenuController(undefined);
    tui = undefined;
  });
}
