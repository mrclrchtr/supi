import type { Theme } from "@earendil-works/pi-coding-agent";
import { Text, truncateToWidth } from "@earendil-works/pi-tui";
import { sanitizeReviewFailureText } from "../../failure-text.ts";
import { reviewerLabel } from "../../reviewer-models.ts";
import { AGENT_RESULT_TOOL_NAME } from "../names.ts";
import { workspaceEndpoints } from "./format.ts";
import type { BackgroundStartDetails } from "./result.ts";
import { resumeLines } from "./resume-info.ts";

function modelLabel(model: unknown, compact: boolean) {
  if (typeof model !== "string") return "";
  return compact ? model.replace(/^[^/\s]+\//, "") : model;
}

function identifiers(run: { batchId?: string; executionId?: string }) {
  const batch = run.batchId && `Batch ${run.batchId}`;
  const id = run.executionId && `Review ID: ${run.executionId}`;
  return [batch, id].filter(Boolean).join(" · ");
}

function startHeading(grouped: boolean, success: boolean) {
  if (!grouped) return "Background Review started";
  return success ? "Background Reviews started" : "Some Background Reviews did not start";
}

/** Keep the grouped summary compact, but retain each outcome on partial launches. */
export function renderBackgroundStart(
  details: BackgroundStartDetails,
  expanded: boolean,
  theme: Theme,
): Text {
  const tasks = (details.tasks ?? [])
    .map((task) => `${theme.fg("accent", task.taskId)} ${theme.fg("dim", `(${task.mode})`)}`)
    .join(` ${theme.fg("dim", "·")} `);
  const reviewer = reviewerLabel(details);
  const { secondOpinions: opinions, workspaceReceipt } = details;
  const grouped = Array.isArray(opinions) && opinions.length > 0;
  const success = grouped && opinions.every((run) => run?.status === "started");
  const heading = startHeading(grouped, success);
  const lines = [`${theme.fg("warning", `● ${heading}`)} ${tasks}`];
  if (grouped) {
    const primary = { ...details, model: reviewer, status: "started", reason: "", slot: null };
    const compact = success && !expanded;
    const rows = [primary, ...opinions].filter(Boolean).map((run) => {
      const label = run.slot === null ? "Primary" : `Slot ${run.slot}`;
      const color = run.status === "started" ? "success" : "error";
      const cause = sanitizeReviewFailureText(String(run.reason ?? ""));
      // The source bounds the reason; a recovery command after it must stay complete.
      const reason = expanded ? cause : truncateToWidth(cause.replace(/\s+/g, " "), 80);
      const model = modelLabel(run.model, compact);
      const row = [label, !success && run.status, model, reason].filter(Boolean).join(" · ");
      const ids = expanded && identifiers(run);
      return theme.fg(color, row) + (ids ? theme.fg("dim", `\n  ${ids}`) : "");
    });
    lines.push(...rows);
  } else if (details.resumeInfo)
    lines.push(
      ...resumeLines(details.resumeInfo, expanded).map((line) => theme.fg("accent", line)),
    );
  else if (reviewer) lines.push(theme.fg("accent", `assigned: ${reviewer}`));
  if (!expanded && !grouped && typeof details.batchId === "string")
    lines[0] += theme.fg("dim", ` · ${details.batchId.slice(0, 8)}`);
  if (details.targetTitle) lines.push(theme.fg("dim", details.targetTitle));
  if (workspaceReceipt && expanded)
    lines.push(theme.fg("dim", workspaceEndpoints(workspaceReceipt)));
  const batch = grouped ? "" : `Batch ${details.batchId} · `;
  if (expanded)
    lines.push(theme.fg("dim", `${batch}results collected with ${AGENT_RESULT_TOOL_NAME}`));
  return new Text(lines.join("\n"), 0, 0);
}
