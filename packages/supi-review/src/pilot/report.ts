import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REVIEW_FEEDBACK_ENTRY_TYPE } from "../feedback/records.ts";
import { REVIEW_PILOT_ENTRY_TYPE } from "./records.ts";
import { analyzeReviewPilotSessions } from "./report-metrics.ts";
import type { ReviewPilotReport, ReviewPilotReportOptions } from "./report-types.ts";

/** Fixed observational limits reported beside every local Review pilot report. */
export const REVIEW_PILOT_REPORT_LIMITS = [
  "No recall: defects the Reviewers did not report are not observed.",
  "No objective accuracy: parent confirmation and relevance are the containing Agent's judgments, not ground truth.",
  "No controlled comparison: projects, profiles, modes, thinking levels, change sizes and verification policies differ between Reviews.",
  "Divergent feedback histories are never merged: the longest history with a valid assessment applies (ties: latest tip recordedAt, then canonical key), and the Review counts in divergentFeedbackHistories.",
] as const;

function sessionFiles(sessionsDir: string): string[] {
  return readdirSync(sessionsDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

const RETAINED_CUSTOM_TYPES = new Set([REVIEW_PILOT_ENTRY_TYPE, REVIEW_FEEDBACK_ENTRY_TYPE]);

interface RetainedSessionEntry {
  readonly id?: string;
  readonly parentId?: string | null;
  readonly type?: "custom";
  readonly customType?: string;
  readonly data?: unknown;
}

function retainSessionEntry(entry: unknown): RetainedSessionEntry | undefined {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return undefined;
  const candidate = entry as Record<string, unknown>;
  const retained: {
    id?: string;
    parentId?: string | null;
    type?: "custom";
    customType?: string;
    data?: unknown;
  } = {};
  if (typeof candidate.id === "string") retained.id = candidate.id;
  if (typeof candidate.parentId === "string" || candidate.parentId === null) {
    retained.parentId = candidate.parentId;
  }
  if (
    candidate.type === "custom" &&
    typeof candidate.customType === "string" &&
    RETAINED_CUSTOM_TYPES.has(candidate.customType)
  ) {
    retained.type = "custom";
    retained.customType = candidate.customType;
    if ("data" in candidate) retained.data = candidate.data;
  }
  return retained;
}

/**
 * Read one saved session JSONL file, retaining only branch topology (`id`, `parentId`) and the
 * payloads of pilot and feedback custom entries; messages, attachments and other transcripts are
 * never retained across files.
 */
export function readReviewPilotEntries(file: string): unknown[] {
  const entries: unknown[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const retained = retainSessionEntry(JSON.parse(line));
      if (retained) entries.push(retained);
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
  const sessions = files.map(readReviewPilotEntries);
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
    limits: [...REVIEW_PILOT_REPORT_LIMITS],
  };
}
