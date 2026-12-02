// Declarative settings screen for SuPi extensions.

import {
  DynamicBorder,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Container, Key, matchesKey, Text } from "@earendil-works/pi-tui";
import { getSupiConfigPath } from "@mrclrchtr/supi-core/config";
import {
  createSettingsContributionCollector,
  type SettingsCollectionDiagnostic,
  type SettingsContext,
  type SettingsModule,
  type SettingsScope,
  SUPI_SETTINGS_COLLECT_EVENT,
} from "@mrclrchtr/supi-core/settings";
import { formatTuiTitleLine } from "@mrclrchtr/supi-core/tui";
import { ScopedSettingsList } from "./scoped-settings-list.ts";
import { readSettingsModules } from "./settings-module-reader.ts";

interface OverlayStatus {
  kind: "warning" | "error";
  message: string;
}

interface OverlayState {
  scope: SettingsScope;
  cwd: string;
  status?: OverlayStatus;
}

function collectSettingsModules(pi: ExtensionAPI) {
  const collector = createSettingsContributionCollector();
  pi.events.emit(SUPI_SETTINGS_COLLECT_EVENT, collector);
  return collector.result();
}

function latestStatus(diagnostics: SettingsCollectionDiagnostic[]): OverlayStatus | undefined {
  const latest = diagnostics.at(-1);
  return latest ? { kind: latest.kind, message: latest.message } : undefined;
}

/** Current edit value of one field, or `undefined` when it cannot be read. */
async function readFieldValue(
  module: SettingsModule,
  context: SettingsContext,
  fieldKey: string,
): Promise<string | undefined> {
  try {
    const { rows } = await module.read(context);
    return rows.find((row) => row.field.key === fieldKey)?.editValue;
  } catch {
    return undefined;
  }
}

/**
 * Wrap modules to track changes that need `/reload`. Each field is compared with
 * its value before its first change in this overlay, so a change that is set back
 * before closing no longer counts. `onChange` receives whether any change is pending.
 */
function trackReloadRequired(
  modules: SettingsModule[],
  onChange: (pending: boolean) => void,
): SettingsModule[] {
  // Value before the first change, per module, scope, and field.
  const baselines = new Map<string, string | undefined>();
  const pending = new Set<string>();
  return modules.map((module) => ({
    id: module.id,
    label: module.label,
    ...(module.subsection === undefined ? {} : { subsection: module.subsection }),
    read: (context) => module.read(context),
    apply: async (request) => {
      const key = JSON.stringify([module.id, request.scope, request.fieldKey]);
      if (!baselines.has(key)) {
        baselines.set(key, await readFieldValue(module, request, request.fieldKey));
      }
      const result = await module.apply(request);
      if (result?.reloadRequired) {
        const baseline = baselines.get(key);
        const current = await readFieldValue(module, request, request.fieldKey);
        // An unreadable value counts as changed, so the reload is still offered.
        if (baseline !== undefined && current === baseline) pending.delete(key);
        else pending.add(key);
        onChange(pending.size > 0);
      }
      return result;
    },
  }));
}

/** Offer `/reload` after the overlay closes; commands can reload, other callers get a hint. */
async function offerReload(ctx: ExtensionContext | ExtensionCommandContext): Promise<void> {
  const message = "Some changed settings take effect only after /reload.";
  if (!("reload" in ctx)) {
    ctx.ui.notify(`${message} Run /reload to apply them.`, "info");
    return;
  }
  if (await ctx.ui.confirm("Reload Pi?", `${message} Reload now?`)) {
    await ctx.reload();
    return;
  }
  ctx.ui.notify(`${message} Run /reload to apply them.`, "info");
}

/** Keep the skill catalog after the smaller fixed settings sections. */
function orderSettingsModules(modules: SettingsModule[]): SettingsModule[] {
  const skills = modules.find((module) => module.id === "skills");
  if (!skills) return modules;
  return [...modules.filter((module) => module.id !== skills.id), skills];
}

/**
 * Open the SuPi settings overlay and resolve once it closes. When a saved change
 * reports `reloadRequired`, closing the overlay offers `/reload` (command contexts)
 * or shows a hint.
 */
export async function openSettingsOverlay(
  pi: ExtensionAPI,
  ctx: ExtensionContext | ExtensionCommandContext,
): Promise<void> {
  const collection = collectSettingsModules(pi);
  // Whether a saved change still needs /reload; checked once the overlay closes.
  let reloadRequired = false;
  let onReloadRequired = () => {};
  const modules = trackReloadRequired(orderSettingsModules(collection.modules), (pending) => {
    reloadRequired = pending;
    onReloadRequired();
  });
  if (modules.length === 0) {
    ctx.ui.notify("No settings registered by SuPi extensions", "info");
    return;
  }

  const initial = await readSettingsModules(modules, {
    scope: "project",
    cwd: ctx.cwd,
    ctx,
  });
  const initialError = initial.errors.at(-1);
  await ctx.ui.custom<void>((tui, theme, _kb, done) => {
    const state: OverlayState = {
      scope: "project",
      cwd: ctx.cwd,
      status: initialError
        ? { kind: "error", message: initialError }
        : latestStatus(collection.diagnostics),
    };
    onReloadRequired = () => {
      rebuildOverlay();
      tui.requestRender();
    };

    const container = new Container();
    const scopedList = new ScopedSettingsList(
      modules,
      initial.loaded,
      state.scope,
      state.cwd,
      ctx,
      theme,
      tui,
      done,
      (message) => {
        state.status = { kind: "error", message };
        rebuildOverlay();
        tui.requestRender();
      },
    );
    scopedList.enableSearch();

    const rebuildOverlay = () => {
      container.clear();
      const scope = (label: string, value: SettingsScope) =>
        value === state.scope
          ? theme.fg("accent", theme.bold(`[${label}]`))
          : theme.fg("dim", label);
      container.addChild(new DynamicBorder((text: string) => theme.fg("borderMuted", text)));
      container.addChild(
        new Text(
          formatTuiTitleLine(
            "SuPi Settings",
            theme,
            `${theme.fg("dim", "Scope")}  ${scope("Project", "project")}  ${scope("Global", "global")}`,
          ),
          0,
          0,
        ),
      );
      const configLine = theme.fg("dim", `Config: ${getSupiConfigPath(state.scope, state.cwd)}`);
      const reloadHint = reloadRequired
        ? ` ${theme.fg("dim", "·")} ${theme.fg("warning", "Reload pending: offered on close")}`
        : "";
      container.addChild(new Text(`${configLine}${reloadHint}`, 1, 0));
      if (state.status) {
        container.addChild(new Text(theme.fg(state.status.kind, state.status.message), 1, 0));
      }
      container.addChild(scopedList);
      container.addChild(new DynamicBorder((text: string) => theme.fg("borderMuted", text)));
    };

    rebuildOverlay();

    const component = {
      render: (width: number) => container.render(width),
      invalidate: () => {
        rebuildOverlay();
        container.invalidate();
      },
      handleInput: (data: string) => {
        if (matchesKey(data, Key.tab) && !scopedList.hasOpenSubmenu()) {
          state.scope = state.scope === "project" ? "global" : "project";
          state.status = undefined;
          void scopedList.reload(state.scope, state.cwd, ctx).then(() => {
            rebuildOverlay();
            tui.requestRender();
          });
          return true;
        }
        scopedList.handleInput(data);
        tui.requestRender();
        return true;
      },
    };

    return component;
  });

  if (reloadRequired) await offerReload(ctx);
}
