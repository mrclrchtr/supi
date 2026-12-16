import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REVIEW_FEEDBACK_ENTRY_TYPE } from "../feedback/records.ts";
import { REVIEW_PILOT_ENTRY_TYPE } from "./records.ts";
import { analyzeReviewPilotSessions } from "./report-metrics.ts";
import type { ReviewPilotReport, ReviewPilotReportOptions } from "./report-types.ts";

function sessionFiles(sessionsDir: string): string[] {
  return readdirSync(sessionsDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

function readSessionEntries(file: string): unknown[] {
  const lines = readFileSync(file, "utf8").split("\n");
  // Session trees need ancestor entries for branch ownership, so files with feedback keep all lines.
  const includeHistory = lines.some((line) => line.includes(REVIEW_FEEDBACK_ENTRY_TYPE));
  const entries: unknown[] = [];
  for (const line of lines) {
    if (!includeHistory && !line.includes(REVIEW_PILOT_ENTRY_TYPE)) continue;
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
 * selects Reviews by their observed start time; file modification times do not exclude restored
 * session files. Records are validated, then filtered by the window, then deduplicated by execution
 * identity across all scanned files in that order. Saved Finding Assessments join their owning
 * Review history. Output is aggregate and evidence-free.
 */
export function readReviewPilotReport(options: ReviewPilotReportOptions): ReviewPilotReport {
  const files = sessionFiles(options.sessionsDir);
  const sessions = files.map(readSessionEntries);
  const analyzed = analyzeReviewPilotSessions(sessions, options);
  return {
    scope: {
      since: options.since === undefined ? null : new Date(options.since).toISOString(),
      until: options.until === undefined ? null : new Date(options.until).toISOString(),
    },
    sessions: { scanned: files.length, withRecords: analyzed.sessionsWithRecords },
    coverage: analyzed.coverage,
    reviews: analyzed.reviews,
    recovery: analyzed.recovery,
    tasks: analyzed.tasks,
  };
}
