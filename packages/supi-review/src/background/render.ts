import type { AgentToolResult, Theme } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { type ReviewerModels, resultModelLabel } from "../reviewer-models.ts";
import { renderRunResult } from "../tool/review_run/render.ts";

const firstText = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const part = content.find((entry) => entry?.type === "text");
  return typeof part?.text === "string" ? part.text : "";
};

interface ReviewRow {
  taskId: string;
  status: string;
  modelId?: string;
  recovery?: string[];
}

function statusRows(rows: unknown, theme: Theme, assignments?: ReviewerModels): string[] {
  if (!Array.isArray(rows)) return [];
  const lines: string[] = [];
  for (const row of rows as ReviewRow[]) {
    if (typeof row?.taskId !== "string" || typeof row.status !== "string") continue;
    const assigned = assignments?.reviewerModelId ?? assignments?.reviewerModels?.[row.taskId];
    const model =
      typeof assigned === "string"
        ? `assigned: ${assigned}`
        : resultModelLabel(row.modelId, Array.isArray(row.recovery) ? row.recovery : undefined);
    const status = ["failed", "timeout", "canceled"].includes(row.status)
      ? theme.fg("warning", row.status)
      : row.status;
    lines.push(
      [row.taskId, status, model && theme.fg("accent", model)].filter(Boolean).join(" · "),
    );
  }
  return lines;
}

/** Show delivered reports or, while waiting, each task's status and assigned model. */
export function renderReviewCollection(
  result: AgentToolResult<unknown>,
  options: { expanded: boolean; isPartial: boolean },
  theme: Theme,
) {
  const details = result.details as
    | (ReviewerModels & { kind?: unknown; taskStates?: unknown })
    | undefined;
  if (details?.kind === "review-batch" && !options.isPartial) {
    return renderRunResult(result, options, theme);
  }
  const rows = statusRows(details?.taskStates, theme, details);
  return new Text(
    rows.length
      ? [theme.fg("dim", "Waiting for Review"), ...rows].join("\n")
      : theme.fg("dim", firstText(result.content)),
    0,
    0,
  );
}

/** Show terminal models per task; use text for cancellation and legacy notices without tasks. */
export function renderReviewText(
  message: { content?: unknown; details?: unknown },
  options: { expanded: boolean },
  theme: Theme,
): Text {
  const details = message.details as { batchId?: string; tasks?: unknown } | undefined;
  const rows = statusRows(details?.tasks, theme);
  if (!rows.length) return new Text(theme.fg("dim", firstText(message.content)), 0, 0);
  if (options.expanded && details?.batchId) rows.push(`Batch ${details.batchId}`);
  const id =
    !options.expanded && typeof details?.batchId === "string"
      ? theme.fg("dim", ` ${details.batchId.slice(0, 8)}`)
      : "";
  return new Text([theme.fg("toolTitle", "Review finished") + id, ...rows].join("\n"), 0, 0);
}
