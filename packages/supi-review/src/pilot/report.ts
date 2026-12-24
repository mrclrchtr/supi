import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { collectedExecutionId } from "../feedback/comparison.ts";
import { REVIEW_FEEDBACK_ENTRY_TYPE } from "../feedback/records.ts";
import { secondOpinionPilotActive } from "../pilot-rollout.ts";
import { REVIEW_PILOT_ENTRY_TYPE, REVIEW_PILOT_FROZEN_ENTRY_TYPE } from "./records.ts";
import { analyzeReviewPilotSessions } from "./report-metrics.ts";
import type { ReviewPilotReport, ReviewPilotReportOptions } from "./report-types.ts";
import { collectReviewUsage, type ReviewUsageIndex } from "./report-usage.ts";

/** Fixed observational limits reported beside every local Review pilot report. */
export const REVIEW_PILOT_REPORT_LIMITS = [
  "No recall: defects the Reviewers did not report are not observed.",
  "No objective accuracy: parent confirmation and relevance are the containing Agent's judgments, not ground truth.",
  "No controlled comparison: projects, profiles, modes, thinking levels, change sizes and verification policies differ between Reviews.",
  secondOpinionPilotActive
    ? "Divergent feedback histories are never merged: the longest history with a valid assessment applies (ties: latest tip recordedAt, then canonical key), and divergentFeedbackHistories counts each affected group of cross-linked Reviews or isolated Review once."
    : "Divergent feedback histories are never merged: the longest history with a valid assessment applies (ties: latest tip recordedAt, then canonical key), and the Review counts in divergentFeedbackHistories.",
] as const;

function sessionFiles(sessionsDir: string): string[] {
  return readdirSync(sessionsDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

const RETAINED_CUSTOM_TYPES = new Set([
  REVIEW_PILOT_ENTRY_TYPE,
  REVIEW_FEEDBACK_ENTRY_TYPE,
  ...(secondOpinionPilotActive ? [REVIEW_PILOT_FROZEN_ENTRY_TYPE] : []),
]);

interface RetainedSessionEntry {
  readonly id?: string;
  readonly parentId?: string | null;
  readonly type?: "custom";
  readonly customType?: string;
  readonly data?: unknown;
  readonly collectedExecutionId?: string;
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
    collectedExecutionId?: string;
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
  const collected = secondOpinionPilotActive && collectedExecutionId(entry);
  if (collected) retained.collectedExecutionId = collected;
  return retained;
}

function isRelevantRetainedEntry(entry: RetainedSessionEntry): boolean {
  return entry.type === "custom" || entry.collectedExecutionId !== undefined;
}

/**
 * Keep relevant pilot or feedback records and only their branch-link ancestors, dropping
 * unrelated session topology such as legacy transcripts.
 */
function retainRelevantTopology(entries: readonly RetainedSessionEntry[]): RetainedSessionEntry[] {
  const relevant: number[] = [];
  entries.forEach((entry, index) => {
    if (isRelevantRetainedEntry(entry)) relevant.push(index);
  });
  if (relevant.length === 0) return [];

  const indexById = new Map<string, number>();
  entries.forEach((entry, index) => {
    if (entry.id !== undefined) indexById.set(entry.id, index);
  });
  const keep = new Set<number>();
  while (relevant.length > 0) {
    const index = relevant.pop();
    if (index === undefined || keep.has(index)) continue;
    keep.add(index);
    const parentId = entries[index]?.parentId;
    if (typeof parentId === "string") {
      const parent = indexById.get(parentId);
      if (parent !== undefined) relevant.push(parent);
    }
  }
  return entries.filter((_, index) => keep.has(index));
}

/**
 * Read one saved session JSONL file, retaining relevant pilot and feedback records plus the
 * branch topology links that connect them; messages, attachments, unrelated entries and other
 * transcripts are never retained across files.
 */
export function readReviewPilotEntries(file: string): unknown[] {
  return scanSession(file);
}

function scanSession(file: string, usage?: ReviewUsageIndex): unknown[] {
  const entries: RetainedSessionEntry[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const entry: unknown = JSON.parse(line);
      if (usage) collectReviewUsage(usage, entry);
      const retained = retainSessionEntry(entry);
      if (retained) entries.push(retained);
    } catch {
      // Partially written trailing lines are skipped.
    }
  }
  return retainRelevantTopology(entries);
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
  const usage: ReviewUsageIndex | undefined = secondOpinionPilotActive ? new Map() : undefined;
  const sessions = files.map((file) => scanSession(file, usage));
  const analyzed = analyzeReviewPilotSessions(sessions, options, usage);
  return {
    scope: {
      since: options.since === undefined ? null : new Date(options.since).toISOString(),
      until: options.until === undefined ? null : new Date(options.until).toISOString(),
    },
    sessions: { scanned: files.length, withRecords: analyzed.sessionsWithRecords },
    coverage: analyzed.coverage,
    ...(analyzed.selection && { selection: analyzed.selection }),
    reviews: analyzed.reviews,
    recovery: analyzed.recovery,
    tasks: analyzed.tasks,
    limits: [
      ...REVIEW_PILOT_REPORT_LIMITS,
      ...(usage
        ? [
            "Additional causes compare each decisive extra with its primary team. Exclusive and group totals require all selected and attempted participants on one branch. Blockers describe reports, not prevented incidents.",
            "Cost per additional cause includes clean extra runs in the same cohort, excludes primary costs and excluded pairs, and is unavailable for incomplete pricing or zero additional causes.",
            "Usage covers only Reviews with a completion record. See reviews.excludedUsageTasksWithoutCompletion for excluded tasks with delivered usage.",
            "Older aggregates and auxiliary calls that Pi combines in one codemode result may hide unpriced calls behind a positive total.",
            "Reviewer usage excludes the containing Agent's verification costs. Prices may be estimates; totals include only observed prices.",
          ]
        : []),
    ],
  };
}
