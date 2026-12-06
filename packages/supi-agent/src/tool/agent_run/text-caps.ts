import { recordDebugEvent } from "@mrclrchtr/supi-core/debug";
import { writeSpillFile } from "@mrclrchtr/supi-core/spill";
import { HUMAN_LANE_MAX_CHARS, MODEL_LANE_MAX_CHARS } from "./bounds.ts";

function truncationMarker(originalLength: number): string {
  return `\n\n[truncated: ${originalLength.toLocaleString("en-US")} total characters]`;
}

function capText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const marker = truncationMarker(text.length);
  return text.slice(0, Math.max(0, limit - marker.length)) + marker;
}

/** Cap model-visible text. Discloses truncation when applied. */
export function capModelText(text: string): string {
  return capText(text, MODEL_LANE_MAX_CHARS);
}

/** Return the number of characters by which text exceeded the cap. */
export function modelTextOverflow(text: string): number {
  return Math.max(0, text.length - MODEL_LANE_MAX_CHARS);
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

/**
 * Marker for a model-lane cut whose complete text is in `path`. It names the 1-based line where
 * Pi's `read` tool continues, so the parent reads only the part it has not seen.
 */
function spillMarker(
  totalCharacters: number,
  totalLines: number,
  nextLine: number,
  path: string,
): string {
  return `\n\n[truncated: ${totalCharacters.toLocaleString("en-US")} total characters, ${totalLines.toLocaleString("en-US")} lines. Rest: read ${path} with offset ${nextLine}]`;
}

/**
 * Cut `text` at a line boundary within `limit` characters, including a marker that names the
 * spill file and the line to continue at. A first line longer than the budget is cut inside the
 * line; the marker then continues at that line, so part of it is read twice.
 */
function capAtLine(text: string, limit: number, path: string): string {
  const lines = text.split("\n");
  // Upper bound for the marker: the continuation line has at most as many digits as the total.
  const budget = limit - spillMarker(text.length, lines.length, lines.length, path).length;
  let end = 0;
  let shown = 0;
  while (shown < lines.length) {
    const next = end + (shown > 0 ? 1 : 0) + lines[shown].length;
    if (next > budget) break;
    end = next;
    shown++;
  }
  if (shown === 0) {
    return text.slice(0, Math.max(0, budget)) + spillMarker(text.length, lines.length, 1, path);
  }
  return text.slice(0, end) + spillMarker(text.length, lines.length, shown + 1, path);
}

/** Task identity for the debug event of a failed spill write. */
export interface ModelLaneTask {
  taskId: string;
  cwd: string;
}

/**
 * Cap a task's final text for the model lane. When the cap applies, the complete text is spilled
 * to a private temporary file, the text is cut at a line boundary, and the truncation marker
 * names the file and the line to continue at. A failed spill write keeps the plain
 * character-count marker and records a warning debug event; it never fails the run.
 */
export function capModelLane(text: string, task: ModelLaneTask): ModelLaneText {
  if (modelTextOverflow(text) === 0) return { text, truncated: false };
  let fullTextPath: string;
  try {
    fullTextPath = writeSpillFile({ owner: "agent", name: "task-output.md", content: text });
  } catch (error) {
    recordDebugEvent({
      source: "supi-agent",
      level: "warning",
      category: "agent-run",
      message: `Agent Run ${task.taskId} report spill failed; the cut part is not readable`,
      cwd: task.cwd,
      data: {
        taskId: task.taskId,
        totalCharacters: text.length,
        errorCode: (error as NodeJS.ErrnoException).code ?? "unknown",
      },
    });
    return { text: capModelText(text), truncated: true };
  }
  return {
    text: capAtLine(text, MODEL_LANE_MAX_CHARS, fullTextPath),
    truncated: true,
    fullTextPath,
  };
}
