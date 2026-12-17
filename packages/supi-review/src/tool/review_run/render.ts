/** TUI renderer for review_run. */

import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Container, Spacer, Text } from "@earendil-works/pi-tui";
import {
  buildTaskSection,
  formatStatusLabel,
  formatVerdictBadge,
  renderError,
  renderPartial,
  renderReviewToolCall,
} from "../../tui/common.ts";
import { renderToolFailure } from "../../tui/tool-failure.ts";
import type {
  ReviewBatchDetails,
  ReviewProgress,
  ReviewScope,
  ReviewTaskResult,
} from "../../types.ts";
import { AGENT_RESULT_TOOL_NAME, REVIEW_RUN_TOOL_NAME } from "../names.ts";
import type {
  ReviewExecutionPartialTaskState,
  ReviewExecutionProgressDetails,
} from "./execution.ts";
import { formatChangedCriteria, formatTargetDivergence } from "./format.ts";
import { isFollowUpTask } from "./input-schema.ts";
import { type BackgroundStartDetails, isBackgroundStart } from "./result.ts";

function countLabel(count: number, singular: string): string {
  return count > 0 ? ` · ${count} ${singular}${count === 1 ? "" : "s"}` : "";
}

function formatTaskCollapsed(result: ReviewTaskResult, theme: Theme): string {
  const warningLabel = countLabel(result.capabilityWarnings?.length ?? 0, "capability warning");
  const criteriaLabel = countLabel(result.criteriaChanges?.length ?? 0, "criteria change");
  if (result.status === "completed") {
    const findingLabel = countLabel(result.findings.length, "finding");
    return `${result.taskId}: ${formatVerdictBadge(result.verdict, theme)}${theme.fg("dim", ` · ${result.mode}${criteriaLabel}${findingLabel}${warningLabel}`)}`;
  }
  const label = formatStatusLabel(
    result.status,
    result.status === "failed" ? result.failureCode : undefined,
    result.status === "timeout" ? result.timeoutMs : undefined,
  );
  return `${result.taskId}: ${theme.fg("warning", label)}${theme.fg("dim", ` · ${result.mode}${criteriaLabel}${warningLabel}`)}`;
}

function formatScopeCount(scope: ReviewScope | undefined): string {
  const count = scope?.paths?.length ?? 0;
  if (count === 0) return "repository-wide";
  return `path focus: ${count} ${count === 1 ? "path" : "paths"}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Display common revision syntax only. Never echo arbitrary input, even during streaming.
function quotedEndpoint(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (value.length > 128) return "[long revision omitted]";
  return /^[\p{L}\p{M}\p{N}._/#@{}~^+-]+$/u.test(value) ? JSON.stringify(value) : "[REDACTED]";
}

function formatRequestedTarget(target: unknown): string {
  if (!isRecord(target)) return "requested target: current filesystem";
  const workingTree = isRecord(target.workingTree) ? target.workingTree : undefined;
  const committed = isRecord(target.committed) ? target.committed : undefined;
  if (!workingTree && !committed) return "requested target: current filesystem";

  if (workingTree) {
    const from = quotedEndpoint(workingTree.from);
    return from
      ? `requested target: from ${from} · uncommitted changes included`
      : "requested target: current filesystem";
  }

  const from = quotedEndpoint(committed?.from);
  const to = quotedEndpoint(committed?.to);
  const endpoints = [
    ...(from ? [`from ${from}`] : []),
    ...(to ? [`to ${to}`] : ['default to "HEAD"']),
  ];
  return `requested target: ${endpoints.join(" · ")} · uncommitted changes excluded`;
}

function followUpLabel(count: number): string {
  return count === 1 ? "Review Follow-up" : `${count} Review Follow-ups`;
}

function taskCallFacts(tasks: unknown): { modes: string; followUps: number } {
  if (!Array.isArray(tasks)) return { modes: "task modes: unspecified", followUps: 0 };
  const modes = new Set<string>();
  let followUps = 0;
  for (const task of tasks) {
    if (!isRecord(task)) continue;
    if (isFollowUpTask(task)) {
      followUps++;
      continue;
    }
    if (task.mode === "change" || task.mode === "state") modes.add(task.mode);
  }
  const orderedModes = ["change", "state"].filter((mode) => modes.has(mode));
  if (followUps > 0) orderedModes.push(`inherited from ${followUpLabel(followUps)}`);
  return {
    modes:
      orderedModes.length > 0
        ? `task modes: ${orderedModes.join(", ")}`
        : "task modes: unspecified",
    followUps,
  };
}

function formatCallScope(paths: unknown, followUps: number): string {
  const scope =
    Array.isArray(paths) && paths.every((path): path is string => typeof path === "string")
      ? { paths }
      : undefined;
  if (scope) return formatScopeCount(scope);
  if (followUps > 0) return `scope: inherited from ${followUpLabel(followUps)}`;
  return formatScopeCount(undefined);
}

/** Render requested Review Target facts, task-owned Review Modes, and Review Scope. */
export function renderRunCall(args: unknown, theme: Theme): Text {
  const params = isRecord(args) ? args : {};
  const { modes, followUps } = taskCallFacts(params.tasks);
  const detail = [
    formatRequestedTarget(params.target),
    modes,
    formatCallScope(params.paths, followUps),
  ].join(" · ");
  return renderReviewToolCall(REVIEW_RUN_TOOL_NAME, "review", theme, detail);
}

type PartialReviewDetails = ReviewExecutionProgressDetails;

function formatProgress(progress: ReviewProgress): string {
  const parts = [`${progress.turns} turns`, `${progress.toolUses} tool uses`];
  if (progress.tokens) parts.push(`${progress.tokens.total.toLocaleString("en-US")} tokens`);
  return parts.join(" · ");
}

function addPartialPreamble(
  container: Container,
  details: PartialReviewDetails,
  theme: Theme,
): void {
  if (details.targetTitle) {
    container.addChild(new Text(theme.fg("dim", `target: ${details.targetTitle}`), 1, 0));
  }
  container.addChild(
    new Text(
      theme.fg("dim", `workspace: ${details.workspacePath ?? "preparing frozen workspace…"}`),
      1,
      0,
    ),
  );
  if (details.reviewerModelId) {
    container.addChild(new Text(theme.fg("dim", `reviewer: ${details.reviewerModelId}`), 1, 0));
  }
  if (details.sharedContext) {
    container.addChild(new Text(theme.fg("dim", `context: ${details.sharedContext}`), 1, 0));
  }
  container.addChild(new Text(theme.fg("dim", `focus: ${formatScopeCount(details.scope)}`), 1, 0));
}

function formatPartialTask(
  taskId: string,
  state: ReviewExecutionPartialTaskState | undefined,
  theme: Theme,
): string {
  const progress = state?.progress ? ` · ${formatProgress(state.progress)}` : "";
  switch (state?.status ?? "waiting") {
    case "running":
      return theme.fg("accent", `● ${taskId}${progress}`);
    case "completed":
      return theme.fg("success", `✓ ${taskId} · complete`);
    case "failed":
    case "canceled":
    case "timeout":
      return theme.fg("warning", `! ${taskId} · ${state?.status}`);
    default:
      return theme.fg("dim", `○ ${taskId} · queued`);
  }
}

function addPartialTasks(container: Container, details: PartialReviewDetails, theme: Theme): void {
  if (!details.taskIds?.length) return;
  container.addChild(new Spacer(1));
  container.addChild(new Text(theme.fg("accent", theme.bold("Tasks")), 1, 0));
  for (const taskId of details.taskIds) {
    container.addChild(
      new Text(formatPartialTask(taskId, details.taskStates?.[taskId], theme), 1, 0),
    );
    const task = details.tasks?.find((candidate) => candidate.id === taskId);
    if (task) {
      const description = [task.profile && `profile: ${task.profile}`, task.instructions]
        .filter(Boolean)
        .join(" · ");
      container.addChild(new Text(theme.fg("dim", `${task.mode}: ${description}`), 1, 0));
    }
  }
}

function partialLabel(completed: number, total: number): string {
  return total > 0 ? `Reviewing… (${completed} of ${total} tasks finished)` : "Reviewing…";
}

function buildExpandedPartial(details: PartialReviewDetails, theme: Theme): Container {
  const completed = details.completedCount ?? 0;
  const total = details.totalCount ?? 0;
  const container = new Container();
  container.addChild(renderPartial(partialLabel(completed, total), theme));
  if (
    !details.targetTitle &&
    !details.workspacePath &&
    !details.reviewerModelId &&
    !(details.taskIds?.length ?? 0)
  ) {
    return container;
  }
  container.addChild(new Spacer(1));
  addPartialPreamble(container, details, theme);
  addPartialTasks(container, details, theme);
  return container;
}

/** Render either progressing or completed review state. */
export function renderRunResult(
  result: {
    content?: Array<{ type: string; text?: string }>;
    details?: unknown;
  },
  options: { expanded: boolean; isPartial: boolean },
  theme: Theme,
  context: { isError: boolean } = { isError: false },
): Component {
  if (options.isPartial) {
    const details = result.details as PartialReviewDetails | undefined;
    if (options.expanded) return buildExpandedPartial(details ?? {}, theme);
    return renderPartial(
      partialLabel(details?.completedCount ?? 0, details?.totalCount ?? 0),
      theme,
    );
  }
  const details = result.details as ReviewBatchDetails | undefined;
  if (context.isError) {
    return renderToolFailure(`${REVIEW_RUN_TOOL_NAME} failed`, result, options.expanded, theme);
  }
  if (!details) return renderError(`${REVIEW_RUN_TOOL_NAME} failed`, theme);
  if (isBackgroundStart(details)) return renderBackgroundStart(details, options.expanded, theme);
  return options.expanded ? buildExpanded(details, theme) : buildCollapsed(details, theme);
}

/** A Background Review start: tasks run on; the report arrives through agent_result. */
function renderBackgroundStart(
  details: BackgroundStartDetails,
  expanded: boolean,
  theme: Theme,
): Text {
  const tasks = (details.tasks ?? [])
    .map((task) => `${theme.fg("accent", task.taskId)} ${theme.fg("dim", `(${task.mode})`)}`)
    .join(` ${theme.fg("dim", "·")} `);
  const lines = [`${theme.fg("warning", "● Background Review started")} ${tasks}`];
  if (details.targetTitle) lines.push(theme.fg("dim", details.targetTitle));
  if (expanded)
    lines.push(
      theme.fg(
        "dim",
        `Batch ${details.batchId} · results collected with ${AGENT_RESULT_TOOL_NAME}`,
      ),
    );
  return new Text(lines.join("\n"), 0, 0);
}

function buildCollapsed(details: ReviewBatchDetails, theme: Theme): Text {
  const tasks = details.results
    .map((result) => formatTaskCollapsed(result, theme))
    .join(` ${theme.fg("dim", "·")} `);
  const anyChange = details.results.some((result) => result.mode === "change");
  const { additions, deletions, files } = details.snapshot.stats;
  const targetDetail = anyChange
    ? `${files} file${files !== 1 ? "s" : ""} · +${additions.toLocaleString("en-US")} / -${deletions.toLocaleString("en-US")}`
    : "frozen after state";
  return new Text(
    `${tasks}\n${theme.fg("dim", `${details.snapshot.title} · ${formatScopeCount(details.scope)} (${targetDetail})`)}`,
    0,
    0,
  );
}

function buildExpanded(details: ReviewBatchDetails, theme: Theme): Container {
  const container = new Container();
  container.addChild(new Text(theme.fg("accent", theme.bold("Review Finished")), 1, 0));
  container.addChild(new Spacer(1));
  container.addChild(
    new Text(`${theme.fg("dim", "target:")} ${theme.fg("muted", details.snapshot.title)}`, 1, 0),
  );
  container.addChild(new Text(theme.fg("dim", `focus: ${formatScopeCount(details.scope)}`), 1, 0));
  const receipt = details.workspaceReceipt;
  container.addChild(
    new Text(
      theme.fg(
        "dim",
        `workspace: ${receipt.status} · from ${receipt.fromCommit ?? "none"} · to ${receipt.toCommit} · ${receipt.includeUncommittedChanges ? "filesystem frozen" : "committed state"}`,
      ),
      1,
      0,
    ),
  );
  const divergence = formatTargetDivergence(details.snapshot);
  if (divergence) container.addChild(new Text(theme.fg("warning", `target: ${divergence}`), 1, 0));
  for (const notice of formatChangedCriteria(details.results)) {
    container.addChild(new Text(theme.fg("warning", notice), 1, 0));
  }
  if (details.cleanupWarning) {
    container.addChild(new Spacer(1));
    container.addChild(
      new Text(theme.fg("warning", `cleanup: ${details.cleanupWarning.message}`), 1, 0),
    );
    container.addChild(new Text(theme.fg("dim", details.cleanupWarning.workspacePath), 1, 0));
  }
  for (const result of details.results) {
    container.addChild(new Spacer(1));
    container.addChild(
      new Text(theme.fg("accent", theme.bold(`${result.taskId} (${result.mode})`)), 1, 0),
    );
    container.addChild(new Text(theme.fg("dim", "─".repeat(40)), 1, 0));
    buildTaskSection(container, result, theme);
  }
  return container;
}
