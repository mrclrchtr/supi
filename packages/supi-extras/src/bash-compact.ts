import type { ExtensionAPI, Theme, ToolRenderers } from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  Text,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { RUNNING_PREVIEW, type RunningPreviewState } from "@mrclrchtr/supi-core/running-preview";
import { BRAILLE_SPINNER_FRAMES } from "@mrclrchtr/supi-core/spinner-frames";
import { devkitLand } from "./bash-devkit-land.ts";
import { landProgress } from "./bash-devkit-land-events.ts";

interface BashState extends RunningPreviewState {
  progress?: Pick<ReturnType<typeof landProgress>, "label" | "landed" | "failed">;
  bashStartedAt?: number;
  bashCall?: Component;
  bashResult?: Component;
}

type RenderContext = Parameters<NonNullable<ToolRenderers["renderCall"]>>[2];

function landSummary(args: unknown, context: RenderContext) {
  // A pre-execution abort also produces a final error. On replay the session
  // may have moved, so only trust a target written in the command itself.
  if (!context.expanded && !context.executionStarted && (context.isPartial || context.isError))
    return;
  const command = (args as { command?: unknown } | undefined)?.command;
  if (typeof command !== "string") return;
  return devkitLand(
    command,
    context.executionStarted || context.expanded ? context.cwd : undefined,
  );
}

/** Land targets are ASCII. Keep the worktree number even when the name must shrink. */
function compactLine(
  prefix: string,
  target: string,
  { detail, elapsed }: { detail: string; elapsed: string },
  width: number,
) {
  const available = width - visibleWidth(prefix);
  if (available < 2) return truncateToWidth(prefix + target, width, "…");
  if (target.length <= available) {
    const room = available - target.length;
    if (visibleWidth(detail + elapsed) <= room) return prefix + target + detail + elapsed;
    if (detail && visibleWidth(detail) <= room) return prefix + target + detail;
    return prefix + target + (visibleWidth(elapsed) <= room ? elapsed : "");
  }
  const suffix = target.match(/-wt\d+$/)?.[0].length ?? 0;
  const tail = Math.min(available - 1, Math.max(suffix, Math.floor(available / 2)));
  return `${prefix}${target.slice(0, available - tail - 1)}…${target.slice(-tail)}`;
}

/** Keep the per-commit command visible without crowding out the target or status. */
function withCheck(line: string, each: string | undefined, width: number) {
  if (!each) return [line];
  const combined = `${line} · ${each}`;
  if (visibleWidth(combined) <= width) return [combined];
  return [line, ...new Text(each, 0, 0).render(width)];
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

function statusIcon(
  theme: Theme,
  seconds: number | undefined,
  failed: boolean,
  confirmed: boolean,
) {
  if (seconds !== undefined) {
    return theme.fg(
      "warning",
      BRAILLE_SPINNER_FRAMES[seconds % BRAILLE_SPINNER_FRAMES.length] ?? "⠋",
    );
  }
  if (failed) return theme.fg("error", "✗");
  return confirmed ? theme.fg("success", "✓") : theme.fg("warning", "·");
}

type LandProgress = ReturnType<typeof landProgress>;

function landHistory(history: LandProgress["history"], theme: Theme, width: number) {
  const lines: string[] = [];
  for (const row of history) {
    if (row.text) lines.push(...new Text(theme.fg(row.tone, row.text), 0, 0).render(width));
    if (!row.phases) continue;
    const indent = row.attempt && width > 4 ? "  " : "";
    const phases = new Text(theme.fg("muted", row.phases.join(" → ")), 0, 0);
    for (const line of phases.render(width - indent.length)) lines.push(indent + line);
  }
  return lines;
}

function landHeading(
  progress: LandProgress,
  theme: Theme,
  target: string,
  { seconds, durationMs }: { seconds?: number; durationMs?: number },
) {
  const { failed, landed, label, commit, failureTitle } = progress;
  const icon = statusIcon(theme, seconds, failed, landed);
  if (seconds !== undefined) {
    const current = failureTitle ?? (label === "" ? "Running" : label);
    return `${icon} ${target} · ${current} · ${seconds}s`;
  }
  const title = landed
    ? theme.fg("success", `Landed · ${commit?.slice(0, 8)}`)
    : theme.fg(failed ? "error" : "warning", failureTitle ?? label);
  // Match Bash's tenths of a second; the raw fallback already includes that duration.
  const elapsed =
    progress.raw || durationMs === undefined
      ? ""
      : theme.fg("muted", ` · ${(durationMs / 1000).toFixed(1)}s`);
  return `${icon} ${title}${elapsed}`;
}

/** A phase event records entry, not success. Only the final Bash result can confirm a landing. */
function expandedLand(
  progress: LandProgress,
  theme: Theme,
  context: RenderContext,
  target: string,
): Component {
  const state = context.state as BashState;
  const seconds = runningSeconds(context, state, false);
  const view = new Container();
  view.addChild({
    render(width) {
      const { history } = progress;
      const heading = landHeading(progress, theme, target, {
        seconds,
        durationMs: context.durationMs,
      });
      const lines = [...new Text(heading, 0, 0).render(width)];
      const indent = width > 4 ? "  " : "";
      if (history.length) lines.push("");
      for (const line of landHistory(history, theme, width - indent.length))
        lines.push(indent + line);
      if (progress.raw)
        lines.push("", ...new Text(theme.fg("muted", "Raw output"), 0, 0).render(width));
      return lines;
    },
    invalidate() {},
  });
  if (progress.raw && state.bashResult) view.addChild(state.bashResult);
  return view;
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
        const summary = context.expanded ? undefined : landSummary(args, context);
        const seconds = runningSeconds(context, state, !!summary);
        if (!summary) return state.bashCall;
        // Pi builds the call slot first. Read this snapshot's result only at paint time.
        return {
          render(width) {
            const progress = summary.jsonl ? state.progress : undefined;
            const status = statusIcon(
              theme,
              seconds,
              context.isError || !!progress?.failed,
              !summary.jsonl || !!progress?.landed,
            );
            const elapsed = seconds === undefined ? "" : theme.fg("muted", ` · ${seconds}s`);
            const prefix = `${status} ${theme.fg("toolTitle", summary.operation)} · `;
            const detail = progress?.label ? ` · ${progress.label}` : "";
            const line = compactLine(prefix, summary.target, { detail, elapsed }, width);
            return withCheck(line, summary.each, width);
          },
          invalidate() {},
        };
      },
      renderResult(result, options, theme, context) {
        const state = context.state as BashState;
        state.bashResult = renderResult(result, options, theme, {
          ...context,
          lastComponent: state.bashResult,
        });
        const summary = landSummary(context.args, context);
        if (!summary) return state.bashResult;
        if (!summary.jsonl) return context.expanded ? state.bashResult : new Container();
        const output = result.content.find((block) => block.type === "text")?.text ?? "";
        const details = result.details as { truncation?: unknown } | undefined;
        const progress = landProgress(output, context, !!details?.truncation);
        const { label, failed, landed } = progress;
        state.progress = { label, failed, landed };
        if (!context.expanded) return new Container();
        return expandedLand(progress, theme, context, summary.target);
      },
    };
  });
}
