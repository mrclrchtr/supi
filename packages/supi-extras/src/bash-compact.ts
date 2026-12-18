import type { ExtensionAPI, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { type Component, Container, truncateToWidth } from "@earendil-works/pi-tui";
import { devkitLand } from "./bash-devkit-land.ts";

interface BashState {
  bashCall?: Component;
  bashResult?: Component;
}

type RenderContext = Parameters<NonNullable<ToolRenderers["renderCall"]>>[2];

function compactSummary(args: unknown, context: RenderContext) {
  if (context.expanded) return;
  // A pre-execution abort also produces a final error. On replay the session
  // may have moved, so only trust a target written in the command itself.
  if (!context.executionStarted && (context.isPartial || context.isError)) return;
  const command = (args as { command?: unknown } | undefined)?.command;
  if (typeof command !== "string") return;
  return devkitLand(command, context.executionStarted ? context.cwd : undefined);
}

/** Keep Pi's renderers active for timer cleanup and expansion. Each slot must
 * receive its own previous native component, never the compact replacement. */
export default function bashCompact(pi: ExtensionAPI): void {
  pi.registerToolRenderer((name, next) => {
    const native = next();
    const { renderCall, renderResult } = native ?? {};
    if (name !== "bash" || !renderCall || !renderResult) return native;
    return {
      ...native,
      renderCall(args, theme, context) {
        const state = context.state as BashState;
        state.bashCall = renderCall(args, theme, { ...context, lastComponent: state.bashCall });
        const summary = compactSummary(args, context);
        if (!summary) return state.bashCall;
        const status = context.isPartial
          ? theme.fg("warning", "⠋")
          : context.isError
            ? theme.fg("error", "✗")
            : theme.fg("success", "✓");
        const line = `${status} ${theme.fg("toolTitle", summary.operation)} · ${summary.target}`;
        return { render: (width) => [truncateToWidth(line, width, "…")], invalidate() {} };
      },
      renderResult(result, options, theme, context) {
        const state = context.state as BashState;
        state.bashResult = renderResult(result, options, theme, {
          ...context,
          lastComponent: state.bashResult,
        });
        return compactSummary(context.args, context) ? new Container() : state.bashResult;
      },
    };
  });
}
