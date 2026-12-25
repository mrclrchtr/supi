import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  truncateHead,
} from "@earendil-works/pi-coding-agent";
import { recordDebugEvent } from "@mrclrchtr/supi-core/debug";
import { truncateHeadToSpill, writeSpillFile } from "@mrclrchtr/supi-core/spill";
import type { ReviewBatchDetails, ReviewReportReference } from "../types.ts";
import { formatReviewDelivery, type ReviewBatchFormatOptions } from "./review_run/format.ts";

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

/** Persist only parent-visible Markdown. A failed write falls back to the legacy bounded report. */
export function createReviewReport(
  details: ReviewBatchDetails,
  options: ReviewBatchFormatOptions,
  cwd: string,
): ReviewReport {
  const { full, overview } = formatReviewDelivery(details, options);
  let fullOutputPath: string;
  try {
    fullOutputPath = writeSpillFile({ owner: "review", name: "review-report.md", content: full });
  } catch (error) {
    recordDebugEvent({
      source: "supi-review",
      level: "warning",
      category: "review-report",
      message: "Review report write failed; falling back to bounded inline delivery",
      cwd,
      data: {
        totalCharacters: full.length,
        errorCode: (error as NodeJS.ErrnoException)?.code ?? "unknown",
      },
    });
    return inlineReport(full);
  }
  const link = [
    `Full report: ${fullOutputPath}`,
    "Use read with offset and limit for findings. Read the file for task summaries, reconciliation reasons and verification evidence.",
    "If unavailable, recollect a live background batch or request the missing details. Never assess from titles alone.",
  ].join("\n");
  const warning = "Index truncated; read the full report for omitted entries.";
  const page = truncateHead(overview, {
    maxBytes:
      DEFAULT_MAX_BYTES - APPENDED_TEXT_BYTE_RESERVE - Buffer.byteLength(link + warning) - 2,
    maxLines: DEFAULT_MAX_LINES - APPENDED_TEXT_LINE_RESERVE - 4,
  });
  return {
    text: [page.content, ...(page.truncated ? [warning] : []), link].join("\n"),
    reference: {
      compact: true,
      truncated: false,
      totalCharacters: full.length,
      fullOutputPath,
      ...(page.truncated && { overviewTruncated: true }),
    },
  };
}

function inlineReport(text: string): ReviewReport {
  const report = truncateHeadToSpill(text, {
    owner: "review",
    name: "review-report.md",
    maxBytes: DEFAULT_MAX_BYTES - APPENDED_TEXT_BYTE_RESERVE,
    maxLines: DEFAULT_MAX_LINES - APPENDED_TEXT_LINE_RESERVE,
  });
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
