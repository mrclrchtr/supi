import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { REVIEW_PILOT_ENTRY_TYPE } from "./records.ts";
import { analyzeReviewPilotSessions } from "./report-metrics.ts";
import type { ReviewPilotReport, ReviewPilotReportOptions } from "./report-types.ts";

function sessionFiles(sessionsDir: string, since: number | undefined): string[] {
  return readdirSync(sessionsDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => since === undefined || statSync(file).mtimeMs >= since)
    .sort();
}

function readPilotEntries(file: string): unknown[] {
  const entries: unknown[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.includes(REVIEW_PILOT_ENTRY_TYPE)) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // Partially written trailing lines are skipped.
    }
  }
  return entries;
}

/**
 * Read the internal read-only baseline report over saved local session files. The time window
 * selects Reviews by their observed start time; records are validated, then filtered by the
 * window, then deduplicated by execution identity across all scanned files in that order. Output
 * is aggregate and evidence-free.
 */
export function readReviewPilotReport(options: ReviewPilotReportOptions): ReviewPilotReport {
  const files = sessionFiles(options.sessionsDir, options.since);
  const sessions = files.map(readPilotEntries);
  const analyzed = analyzeReviewPilotSessions(sessions, options);
  return {
    scope: {
      since: options.since === undefined ? null : new Date(options.since).toISOString(),
      until: options.until === undefined ? null : new Date(options.until).toISOString(),
    },
    sessions: { scanned: files.length, withRecords: analyzed.sessionsWithRecords },
    coverage: analyzed.coverage,
    reviews: analyzed.reviews,
    tasks: analyzed.tasks,
  };
}
