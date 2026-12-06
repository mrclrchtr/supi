import { recordDebugEvent } from "@mrclrchtr/supi-core/debug";
import { truncateHeadToSpill } from "@mrclrchtr/supi-core/spill";
import { HUMAN_LANE_MAX_CHARS, MODEL_LANE_MAX_BYTES } from "./bounds.ts";

function truncationMarker(originalLength: number): string {
  return `\n\n[truncated: ${originalLength.toLocaleString("en-US")} total characters]`;
}

function capText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const marker = truncationMarker(text.length);
  return text.slice(0, Math.max(0, limit - marker.length)) + marker;
}

/** Cap human-visible text. Discloses truncation when applied. */
export function capHumanText(text: string): string {
  return capText(text, HUMAN_LANE_MAX_CHARS);
}

/** Return the number of characters by which text exceeded the human cap. */
export function humanTextOverflow(text: string): number {
  return Math.max(0, text.length - HUMAN_LANE_MAX_CHARS);
}

/** Model-lane text of one task, with the spill file that holds the complete text when cut. */
export interface ModelLaneText {
  text: string;
  truncated: boolean;
  /** Private temporary file with the complete text; absent when not cut or the write failed. */
  fullTextPath?: string;
}

/** Task identity for the debug event of a failed spill write. */
export interface ModelLaneTask {
  taskId: string;
  cwd: string;
}

/**
 * Cap a task's final text for the model lane at {@link MODEL_LANE_MAX_BYTES}; there is no line
 * limit, the aggregate bound applies Pi's. When the cap applies, the head is kept at a line boundary, the complete text is spilled
 * to a private temporary file, and the notice names the file and the `read` offset to continue
 * at. A failed spill write keeps a notice without a file and records a warning debug event; it
 * never fails the run.
 */
export function capModelLane(text: string, task: ModelLaneTask): ModelLaneText {
  const lane = truncateHeadToSpill(text, {
    owner: "agent",
    name: "task-output.md",
    maxBytes: MODEL_LANE_MAX_BYTES,
    maxLines: Number.MAX_SAFE_INTEGER,
  });
  if (!lane.truncated) return { text, truncated: false };
  if (lane.spillError !== undefined) {
    recordDebugEvent({
      source: "supi-agent",
      level: "warning",
      category: "agent-run",
      message: `Agent Run ${task.taskId} report spill failed; the cut part is not readable`,
      cwd: task.cwd,
      data: {
        taskId: task.taskId,
        totalCharacters: text.length,
        errorCode: (lane.spillError as NodeJS.ErrnoException).code ?? "unknown",
      },
    });
  }
  return {
    text: lane.text,
    truncated: true,
    ...(lane.fullOutputPath ? { fullTextPath: lane.fullOutputPath } : {}),
  };
}
