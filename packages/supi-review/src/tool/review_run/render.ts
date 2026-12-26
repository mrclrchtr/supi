/** TUI renderer for review_run. */

import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Container, Spacer, Text } from "@earendil-works/pi-tui";
import { formatChangedCriteria } from "../../criteria-change-format.ts";
import { recoveryModels, resultModelLabel, reviewerLabel } from "../../reviewer-models.ts";
import { assessmentLines, formatAssessmentBadge } from "../../tui/assessment.ts";
import {
  buildTaskSection,
  formatStatusLabel,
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
import { REVIEW_RUN_TOOL_NAME } from "../names.ts";
import { deliveryLabel } from "./assessment-format.ts";
import type {
  ReviewExecutionProgressDetails as PartialReviewDetails,
  ReviewExecutionPartialTaskState,
} from "./execution.ts";
import { isBatchVerification, isFollowUpTask, isVerificationTask } from "./follow-up-selector.ts";
import { formatTargetDivergence, verificationLines, workspaceEndpoints } from "./format.ts";
import { renderBackgroundStart } from "./render-start.ts";
import { isBackgroundStart } from "./result.ts";
import { resumeLines } from "./resume-info.ts";
import { pendingReviewTasks } from "./structured.ts";
import { isRecord } from "./submission-fields.ts";

function countLabel(count: number, singular: string): string {
  return count > 0 ? ` · ${count} ${singular}${count === 1 ? "" : "s"}` : "";
}

function formatTaskCollapsed(
  result: ReviewTaskResult,
  details: ReviewBatchDetails,
  theme: Theme,
): string {
  const labelModel = resultModelLabel(result.modelId, recoveryModels(result));
  const model = labelModel ? ` · ${theme.fg("accent", labelModel)}` : "";
  const repeated = details.delivery?.some(
    (entry) => entry.taskId === result.taskId && entry.status === "repeat",
  );
  const findings = result.status === "completed" ? result.findings.length : 0;
  const criteria = countLabel(result.criteriaChanges?.length ?? 0, "criteria change");
  const counts = (repeated ? " · repeat" : "") + criteria + countLabel(findings, "finding");
  const warnings = countLabel(result.capabilityWarnings?.length ?? 0, "capability warning");
  const suffix =
    model + (counts && theme.fg("dim", counts)) + (warnings && theme.fg("warning", warnings));
  if (result.status === "completed") {
    return [
      `${result.taskId}: ${formatAssessmentBadge(result, theme)}${suffix}`,
      ...assessmentLines(result, theme, false).map((line) => `  ${line}`),
    ].join("\n");
  }
  const label = formatStatusLabel(
    result.status,
    result.status === "failed" ? result.failureCode : undefined,
    result.status === "timeout" ? result.timeoutMs : undefined,
  );
  return `${result.taskId}: ${theme.fg("warning", label)}${suffix}`;
}

function formatScopeCount(scope: ReviewScope | undefined): string {
  const count = scope?.paths?.length ?? 0;
  if (count === 0) return "repository-wide";
  return `path focus: ${count} ${count === 1 ? "path" : "paths"}`;
}

// Display common revision syntax only. Never echo arbitrary input, even during streaming.
function quotedEndpoint(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (value.length > 128) return "[long revision omitted]";
  return /^[\p{L}\p{M}\p{N}._/#@{}~^+-]+$/u.test(value) ? JSON.stringify(value) : "[REDACTED]";
}

function formatRequestedTarget(target: unknown, grouped: boolean): string {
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

  const hash = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
  if (
    grouped &&
    typeof committed?.from === "string" &&
    typeof committed.to === "string" &&
    hash.test(committed.from) &&
    hash.test(committed.to)
  ) {
    return `committed ${committed.from.slice(0, 7)}..${committed.to.slice(0, 7)}`;
  }
  const from = quotedEndpoint(committed?.from);
  const to = quotedEndpoint(committed?.to);
  const endpoints = [
    ...(from ? [`from ${from}`] : []),
    ...(to ? [`to ${to}`] : ['default to "HEAD"']),
  ];
  return `requested target: ${endpoints.join(" · ")} · uncommitted changes excluded`;
}

function savedTaskLabel(count: number, label: string): string {
  if (!count) return "";
  return count === 1 ? label : `${count} ${label}s`;
}

function taskCallFacts(tasks: unknown): { modes: string; inherited: string } {
  if (!Array.isArray(tasks)) return { modes: "task modes: unspecified", inherited: "" };
  if (isBatchVerification(tasks[0]))
    return { modes: "task modes: change", inherited: "batch Fix Verification" };
  const modes = new Set<string>();
  let followUps = 0;
  let verifications = 0;
  for (const task of tasks) {
    if (!isRecord(task)) continue;
    if (isVerificationTask(task)) {
      verifications++;
      continue;
    }
    if (isFollowUpTask(task)) {
      followUps++;
      continue;
    }
    if (task.mode === "change" || task.mode === "state") modes.add(task.mode);
  }
  const orderedModes = ["change", "state"].filter((mode) => modes.has(mode));
  const inherited = [
    savedTaskLabel(followUps, "Review Follow-up"),
    savedTaskLabel(verifications, "Fix Verification"),
  ]
    .filter(Boolean)
    .join(" and ");
  if (inherited) orderedModes.push(`inherited from ${inherited}`);
  return {
    modes:
      orderedModes.length > 0
        ? `task modes: ${orderedModes.join(", ")}`
        : "task modes: unspecified",
    inherited,
  };
}

function formatCallScope(paths: unknown, inherited: string): string {
  if (Array.isArray(paths) && paths.every((path): path is string => typeof path === "string"))
    return formatScopeCount({ paths });
  return inherited ? `scope: inherited from ${inherited}` : formatScopeCount(undefined);
}

/** Render requested Review Target facts, task-owned Review Modes, and Review Scope. */
export function renderRunCall(args: unknown, theme: Theme): Text {
  const params = isRecord(args) ? args : {};
  const { modes, inherited } = taskCallFacts(params.tasks);
  const first = Array.isArray(params.tasks) ? params.tasks[0] : undefined;
  const scope = formatCallScope(params.paths, inherited);
  const detail =
    isRecord(first) && "resume" in first
      ? "resume · original target and assignment"
      : `${formatRequestedTarget(params.target, isRecord(params.secondOpinions))} · ${modes} · ${scope}`;
  const slots = isRecord(params.secondOpinions) ? params.secondOpinions.slots : undefined;
  const opinions = Array.isArray(slots) ? countLabel(slots.length, "second opinion") : "";
  return renderReviewToolCall("Review Run", "", theme, { secondary: detail + opinions });
}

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
  const add = (line: string) => container.addChild(new Text(theme.fg("dim", line), 1, 0));
  if (details.targetTitle) add(`target: ${details.targetTitle}`);
  add(`workspace: ${details.workspacePath ?? "preparing frozen workspace…"}`);
  const reviewer = reviewerLabel(details);
  if (details.resumeInfo) resumeLines(details.resumeInfo).forEach(add);
  else if (reviewer) add(`assigned: ${reviewer}`);
  if (details.sharedContext) add(`context: ${details.sharedContext}`);
  add(`focus: ${formatScopeCount(details.scope)}`);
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
    !reviewerLabel(details) &&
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
    const reviewer = reviewerLabel(details);
    const [resume] = resumeLines(details?.resumeInfo, false);
    return renderPartial(
      partialLabel(details?.completedCount ?? 0, details?.totalCount ?? 0) +
        (resume ? ` · ${resume}` : reviewer ? ` · assigned: ${reviewer}` : ""),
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
function runningLabel(details: ReviewBatchDetails): string | undefined {
  if ("terminalFailure" in details && details.terminalFailure === true) return "Review Failed";
  if (!("complete" in details) || details.complete !== false) return undefined;
  const pending = pendingReviewTasks(details);
  if (!pending.length) return "Finalizing Review";
  const ids = pending.map((task) => task.taskId);
  const reviewer = reviewerLabel(details, ids);
  if (details.reviewerModels && reviewer) return `Review still running · assigned: ${reviewer}`;
  return `Review still running: ${ids.join(", ")}${reviewer ? ` · assigned: ${reviewer}` : ""}`;
}

function buildCollapsed(details: ReviewBatchDetails, theme: Theme): Text {
  const running = runningLabel(details);
  const lines = details.results.map((result) => formatTaskCollapsed(result, details, theme));
  const anyChange = details.results.some((result) => result.mode === "change");
  const { additions, deletions, files } = details.snapshot.stats;
  const targetDetail = anyChange
    ? `${files} file${files !== 1 ? "s" : ""} · +${additions.toLocaleString("en-US")} / -${deletions.toLocaleString("en-US")}`
    : "frozen after state";
  for (const line of resumeLines(details.resumeInfo, false))
    lines.unshift(theme.fg("accent", line));
  if (running) lines.unshift(theme.fg("warning", running));
  const scope = details.scope?.paths?.length ? ` · ${formatScopeCount(details.scope)}` : "";
  lines.push(theme.fg("dim", targetDetail + scope));
  if (details.snapshot.divergedFrom) lines.push(theme.fg("warning", "Divergent review target"));
  if (details.cleanupWarning) lines.push(theme.fg("warning", "Workspace release failed"));
  return new Text(lines.join("\n"), 0, 0);
}

function appendReportPath(
  container: Container,
  output: ReviewBatchDetails["output"],
  theme: Theme,
) {
  if (!output?.compact && !output?.truncated) return;
  const cut = output.truncated || output.overviewTruncated;
  const subject = output.compact ? "Index" : "Report";
  const label = cut ? `${subject} truncated · ` : "";
  const note = `${label}Full report: ${output.fullOutputPath ?? "unavailable"}`;
  container.addChild(new Text(theme.fg(cut ? "warning" : "dim", note), 1, 0));
}

function buildExpanded(details: ReviewBatchDetails, theme: Theme): Container {
  const container = new Container();
  const heading = runningLabel(details) ?? "Review Finished";
  container.addChild(new Text(theme.fg("accent", theme.bold(heading)), 1, 0));
  container.addChild(new Spacer(1));
  container.addChild(
    new Text(`${theme.fg("dim", "target:")} ${theme.fg("muted", details.snapshot.title)}`, 1, 0),
  );
  container.addChild(new Text(theme.fg("dim", `focus: ${formatScopeCount(details.scope)}`), 1, 0));
  const receipt = details.workspaceReceipt;
  const workspace = `Frozen workspace: ${receipt.status} · ${workspaceEndpoints(receipt)} · live checkout may differ`;
  container.addChild(new Text(theme.fg("dim", workspace), 1, 0));
  for (const line of resumeLines(details.resumeInfo))
    container.addChild(new Text(theme.fg("accent", line), 1, 0));
  for (const line of verificationLines(details)) container.addChild(new Text(line, 1, 0));
  appendReportPath(container, details.output, theme);
  const divergence = formatTargetDivergence(details.snapshot);
  if (divergence) container.addChild(new Text(theme.fg("warning", `target: ${divergence}`), 1, 0));
  for (const { kind, text } of formatChangedCriteria(details.results, "overview")) {
    container.addChild(new Text(theme.fg(kind === "source" ? "dim" : "warning", text), 1, 0));
  }
  if ("failureReason" in details && typeof details.failureReason === "string")
    container.addChild(new Text(theme.fg("error", details.failureReason), 1, 0));
  if (details.cleanupWarning) {
    container.addChild(new Spacer(1));
    container.addChild(
      new Text(theme.fg("warning", `Release: ${details.cleanupWarning.message}`), 1, 0),
    );
    container.addChild(new Text(theme.fg("dim", details.cleanupWarning.workspacePath), 1, 0));
    container.addChild(
      new Text(theme.fg("warning", `Recovery: ${details.cleanupWarning.recoveryCommand}`), 1, 0),
    );
  }
  for (const result of details.results) {
    container.addChild(new Spacer(1));
    container.addChild(
      new Text(
        theme.fg(
          "accent",
          theme.bold(`${result.taskId} (${result.mode})${deliveryLabel(details, result.taskId)}`),
        ),
        1,
        0,
      ),
    );
    container.addChild(new Text(theme.fg("dim", "─".repeat(40)), 1, 0));
    buildTaskSection(container, result, theme);
  }
  return container;
}
