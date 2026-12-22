import {
  type ExtensionFactory,
  initTheme,
  type Theme,
  type ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import { createOfflineSession } from "./offline-session.ts";

/** Resolve the active renderer chain without prompting the provider or executing the fixture's tool.
 * Use a stable display cwd rather than exposing the temporary session directory in snapshots.
 */
export async function withOfflineRenderer<T>(
  toolName: string,
  extensionFactories: ExtensionFactory[],
  draw: (frame: { theme: Theme; renderers: ToolRenderers; cwd: string; outputPad: number }) => T,
): Promise<T> {
  initTheme("dark", false);
  // Pi shares the initialized theme between module loaders; no public getter is available.
  const theme = (globalThis as Record<symbol, Theme>)[
    Symbol.for("@earendil-works/pi-coding-agent:theme")
  ];
  if (!theme) throw new Error("Pi did not initialize the preview theme");
  const session = await createOfflineSession({ extensionFactories });
  try {
    const renderers = session.resolveToolRenderers(toolName);
    if (!renderers?.renderCall || !renderers.renderResult)
      throw new Error(`Missing renderers for ${toolName}`);
    return await draw({ theme, renderers, cwd: "/demo/supi-wt2", outputPad: 1 });
  } finally {
    await session.dispose();
  }
}
