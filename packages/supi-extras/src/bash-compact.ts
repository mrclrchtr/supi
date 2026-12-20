import type { ExtensionAPI, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { type Component, Container, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { RUNNING_PREVIEW, type RunningPreviewState } from "@mrclrchtr/supi-core/running-preview";
import { BRAILLE_SPINNER_FRAMES } from "@mrclrchtr/supi-core/spinner-frames";
import { devkitLand } from "./bash-devkit-land.ts";

interface BashState extends RunningPreviewState {
  bashStartedAt?: number;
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

/** Land targets are ASCII. Keep the worktree number even when the name must shrink. */
function compactLine(prefix: string, target: string, elapsed: string, width: number) {
  const available = width - visibleWidth(prefix);
  if (available < 2) return truncateToWidth(prefix + target, width, "…");
  if (target.length <= available) {
    return prefix + target + (target.length + visibleWidth(elapsed) <= available ? elapsed : "");
  }
  const suffix = target.match(/-wt\d+$/)?.[0].length ?? 0;
  const tail = Math.min(available - 1, Math.max(suffix, Math.floor(available / 2)));
  return `${prefix}${target.slice(0, available - tail - 1)}…${target.slice(-tail)}`;
}

/** Pi's Bash timer already invalidates the row every second, even without output. */
function runningSeconds(context: RenderContext, state: BashState, compact: boolean) {
  if (!context.executionStarted || !context.isPartial) return;
  const preview = state[RUNNING_PREVIEW];
  if (preview) {
    preview.applied = compact;
    return Math.floor(preview.elapsedMs / 1000);
  }
  const now = performance.now();
  state.bashStartedAt ??= now;
  return Math.floor((now - state.bashStartedAt) / 1000);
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
        const seconds = runningSeconds(context, state, !!summary);
        if (!summary) return state.bashCall;
        const status =
          seconds !== undefined
            ? theme.fg(
                "warning",
                BRAILLE_SPINNER_FRAMES[seconds % BRAILLE_SPINNER_FRAMES.length] ?? "⠋",
              )
            : context.isError
              ? theme.fg("error", "✗")
              : theme.fg("success", "✓");
        const elapsed = seconds === undefined ? "" : theme.fg("muted", ` · ${seconds}s`);
        const prefix = `${status} ${theme.fg("toolTitle", summary.operation)} · `;
        return {
          render: (width) => [compactLine(prefix, summary.target, elapsed, width)],
          invalidate() {},
        };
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
