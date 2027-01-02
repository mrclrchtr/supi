import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hasReviewFact, type RetainedEntry, retainEntry } from "../comparison/entries.ts";
import { retainLinked } from "../comparison/saved-session.ts";
import { pilotDelivery, readPilotDelivery } from "./report-delivery.ts";
import { analyzeReviewPilotSessions } from "./report-metrics.ts";
import type { ReviewPilotReport, ReviewPilotReportOptions } from "./report-types.ts";
import { collectReviewUsage, type ReviewUsageIndex } from "./report-usage.ts";

/** Fixed observational limits reported beside every local Review pilot report. */
export const REVIEW_PILOT_REPORT_LIMITS = [
  "No recall: defects the Reviewers did not report are not observed.",
  "No objective accuracy: parent confirmation and relevance are the containing Agent's judgments, not ground truth. The Agent may have written the code and may be biased.",
  "No controlled comparison: user instructions, provider permissions and local model availability can change which slots run. Primary teams can split profiles across tasks; each extra gets one inline task, no web or codemode tools and no fresh inspection retry. Only a submission guard interruption permits submission-only recovery, potentially with the configured recovery model. Projects, modes, thinking levels, change sizes and verification policies also differ.",
  "Divergent feedback histories are never merged: the longest history with a valid assessment applies (ties: latest tip recordedAt, then canonical key), and divergentFeedbackHistories counts each affected group of cross-linked Reviews or isolated Review once.",
] as const;

function sessionFiles(sessionsDir: string): string[] {
  return readdirSync(sessionsDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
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
  const entries: (RetainedEntry & { [pilotDelivery]?: ReturnType<typeof readPilotDelivery> })[] =
    [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const entry: unknown = JSON.parse(line);
      if (usage) collectReviewUsage(usage, entry);
      const retained = retainEntry(entry);
      if (!retained) continue;
      const delivery = readPilotDelivery(entry);
      entries.push(delivery ? { ...retained, [pilotDelivery]: delivery } : retained);
    } catch {
      // Partially written trailing lines are skipped.
    }
  }
  return retainLinked(entries, (entry) => hasReviewFact(entry) || pilotDelivery in entry);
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
  const usage: ReviewUsageIndex = new Map();
  const sessions = files.map((file) => scanSession(file, usage));
  const analyzed = analyzeReviewPilotSessions(sessions, options, usage);
  return {
    scope: {
      since: options.since === undefined ? null : new Date(options.since).toISOString(),
      until: options.until === undefined ? null : new Date(options.until).toISOString(),
    },
    sessions: { scanned: files.length, withRecords: analyzed.sessionsWithRecords },
    coverage: analyzed.coverage,
    selection: analyzed.selection,
    reviews: analyzed.reviews,
    recovery: analyzed.recovery,
    tasks: analyzed.tasks,
    limits: [
      ...REVIEW_PILOT_REPORT_LIMITS,
      "Additional causes compare each decisive extra with its primary team. Exclusive and group totals require all selected and attempted participants on one branch. Blockers describe reports, not prevented incidents.",
      "Cost per additional cause includes clean extra runs in the same cohort, excludes primary costs and excluded pairs, and is unavailable for incomplete pricing or zero additional causes.",
      "Usage covers only Reviews with a completion record. See reviews.excludedUsageTasksWithoutCompletion for excluded tasks with delivered usage.",
      "Older aggregates and auxiliary calls that Pi combines in one codemode result may hide unpriced calls behind a positive total.",
      "Reviewer usage excludes the containing Agent's verification costs. Prices may be estimates; totals include only observed prices.",
    ],
  };
}
