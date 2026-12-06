import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "@earendil-works/pi-coding-agent";
import { recordDebugEvent } from "@mrclrchtr/supi-core/debug";
import { truncateHeadToSpill } from "@mrclrchtr/supi-core/spill";
import type { ReviewReportReference } from "../types.ts";

/**
 * Room left in Pi's output limits for text appended after the report head: the Post-Review
 * Policy, the still-running line of a partial collection, and the ignored-settings note.
 */
const APPENDED_TEXT_BYTE_RESERVE = 4_000;
const APPENDED_TEXT_LINE_RESERVE = 32;

/** Bounded model-facing Review report and where its complete text is. */
export interface ReviewReport {
  text: string;
  reference: ReviewReportReference;
}

/**
 * Bound a formatted Review report to Pi's tool output limits, minus a reserve for appended text.
 * A longer report keeps its head at a line boundary and is spilled to a private temporary file;
 * the notice names the file and the `read` offset to continue at (Review ADR 0021). A failed
 * spill write keeps a notice without a file and records a warning debug event; the report
 * reference then has no `fullOutputPath`, and the Post-Review Policy says findings may be missing.
 */
export function createReviewReport(text: string, cwd: string): ReviewReport {
  const report = truncateHeadToSpill(text, {
    owner: "review",
    name: "review-report.md",
    maxBytes: DEFAULT_MAX_BYTES - APPENDED_TEXT_BYTE_RESERVE,
    maxLines: DEFAULT_MAX_LINES - APPENDED_TEXT_LINE_RESERVE,
  });
  if (report.spillError !== undefined) {
    recordDebugEvent({
      source: "supi-review",
      level: "warning",
      category: "review-report",
      message: "Review report spill failed; the cut part is not readable",
      cwd,
      data: {
        totalCharacters: text.length,
        errorCode: (report.spillError as NodeJS.ErrnoException).code ?? "unknown",
      },
    });
  }
  return {
    text: report.text,
    reference: {
      truncated: report.truncated,
      totalCharacters: text.length,
      ...(report.fullOutputPath ? { fullOutputPath: report.fullOutputPath } : {}),
      ...(report.nextOffset === undefined ? {} : { nextOffset: report.nextOffset }),
    },
  };
}
