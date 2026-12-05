import { writeSpillFile } from "@mrclrchtr/supi-core/spill";
import { HUMAN_LANE_MAX_CHARS, MODEL_LANE_MAX_CHARS } from "./bounds.ts";

function truncationMarker(originalLength: number, fullTextPath?: string): string {
  const total = `${originalLength.toLocaleString("en-US")} total characters`;
  if (!fullTextPath) return `\n\n[truncated: ${total}]`;
  return `\n\n[truncated: ${total}; full text: ${fullTextPath} (read it with the read tool, using offset and limit)]`;
}

function capText(text: string, limit: number, fullTextPath?: string): string {
  if (text.length <= limit) return text;
  const marker = truncationMarker(text.length, fullTextPath);
  return text.slice(0, Math.max(0, limit - marker.length)) + marker;
}

/**
 * Cap model-visible text. Discloses truncation when applied; when `fullTextPath` is given, the
 * marker names that file and how to read the rest.
 */
export function capModelText(text: string, fullTextPath?: string): string {
  return capText(text, MODEL_LANE_MAX_CHARS, fullTextPath);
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
 * Cap a task's final text for the model lane. When the cap applies, the complete text is spilled
 * to a private temporary file and the truncation marker names it, so the cut part stays readable.
 * A failed spill write keeps the plain marker; it never fails the run.
 */
export function capModelLane(text: string): ModelLaneText {
  if (modelTextOverflow(text) === 0) return { text, truncated: false };
  let fullTextPath: string | undefined;
  try {
    fullTextPath = writeSpillFile({ owner: "agent", name: "task-output.md", content: text });
  } catch {
    fullTextPath = undefined;
  }
  return {
    text: capModelText(text, fullTextPath),
    truncated: true,
    ...(fullTextPath ? { fullTextPath } : {}),
  };
}
