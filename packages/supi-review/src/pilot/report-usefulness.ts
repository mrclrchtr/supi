import { findingReferenceKey } from "../feedback/records.ts";
import type { ReviewPilotCompletionRecord, ReviewPilotStartRecord } from "./records.ts";
import { comparisonId, rate, taskComparisonKey } from "./report-aggregate.ts";
import type {
  ReviewPilotJoinedAssessment,
  ReviewPilotJoinedFinding,
  ReviewPilotJoinedReview,
} from "./report-assessments.ts";
import type {
  ReviewPilotExcludedReviews,
  ReviewPilotUsefulnessMetrics,
  ReviewPilotUsefulnessSummary,
} from "./report-types.ts";

/** Observed usefulness metrics keyed by comparison id, plus the whole-report summary. */
export interface ReviewPilotUsefulnessResult {
  readonly total: ReviewPilotUsefulnessSummary;
  readonly byComparison: ReadonlyMap<string, ReviewPilotUsefulnessMetrics>;
}

interface UsefulnessCounts {
  hits: number;
  reviews: number;
}

interface ReviewHitCounts {
  readonly total: number;
  readonly byComparison: ReadonlyMap<string, number>;
}

type ReviewEligibility =
  | { readonly kind: "eligible"; readonly hits: ReviewHitCounts }
  | {
      readonly kind: "incompleteResults" | "unassessed" | "partiallyAssessed" | "unknownUsefulness";
    };

/** Zeroed usefulness metrics for a comparison group without eligible Reviews. */
export function emptyUsefulnessMetrics(): ReviewPilotUsefulnessMetrics {
  return {
    hits: 0,
    reviews: 0,
    perReviewYield: rate(0, 0),
  };
}

function isUsefulFinding(assessment: ReviewPilotJoinedAssessment | undefined): boolean {
  return assessment?.correctness === "confirmed" && assessment.relevance === "relevant";
}

/**
 * Whether a recorded assessment determines contribution to observed usefulness. A refuted finding
 * is known not to contribute regardless of relevance; a confirmed finding needs known relevance.
 */
function isKnownUsefulness(assessment: ReviewPilotJoinedAssessment): boolean {
  if (assessment.correctness === "refuted") return true;
  return assessment.correctness === "confirmed" && assessment.relevance !== "unknown";
}

function duplicateGroupRoots(findings: readonly ReviewPilotJoinedFinding[]): Map<string, string> {
  const parent = new Map<string, string>();
  for (const finding of findings) {
    const key = findingReferenceKey(finding);
    parent.set(key, key);
  }
  const find = (key: string): string => {
    let root = key;
    while (parent.get(root) !== root) {
      const next = parent.get(root);
      if (next === undefined) break;
      root = next;
    }
    let current = key;
    while (current !== root) {
      const next = parent.get(current);
      if (next === undefined) break;
      parent.set(current, root);
      current = next;
    }
    return root;
  };
  const union = (left: string, right: string): void => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parent.set(rightRoot, leftRoot);
  };
  for (const finding of findings) {
    const duplicateOf = finding.assessment?.duplicateOf;
    if (!duplicateOf || duplicateOf.executionId !== undefined) continue;
    const target = findingReferenceKey(duplicateOf);
    if (parent.has(target)) union(findingReferenceKey(finding), target);
  }
  const roots = new Map<string, string>();
  for (const key of parent.keys()) roots.set(key, find(key));
  return roots;
}

function reviewHitCounts(findings: readonly ReviewPilotJoinedFinding[]): ReviewHitCounts {
  const roots = duplicateGroupRoots(findings);
  const groups = new Map<string, ReviewPilotJoinedFinding[]>();
  for (const finding of findings) {
    const root = roots.get(findingReferenceKey(finding)) ?? findingReferenceKey(finding);
    let group = groups.get(root);
    if (!group) {
      group = [];
      groups.set(root, group);
    }
    group.push(finding);
  }
  const comparisonGroups = new Map<string, Set<string>>();
  let total = 0;
  for (const [root, groupFindings] of groups) {
    const useful = groupFindings.filter((finding) => isUsefulFinding(finding.assessment));
    if (useful.length === 0) continue;
    total++;
    for (const finding of useful) {
      const id = comparisonId(finding.comparison);
      let groupRoots = comparisonGroups.get(id);
      if (!groupRoots) {
        groupRoots = new Set();
        comparisonGroups.set(id, groupRoots);
      }
      groupRoots.add(root);
    }
  }
  return {
    total,
    byComparison: new Map([...comparisonGroups].map(([id, groupRoots]) => [id, groupRoots.size])),
  };
}

function hasCompleteResults(completion: ReviewPilotCompletionRecord): boolean {
  if (completion.status !== "completed" || completion.tasks.length === 0) return false;
  return completion.tasks.every(
    (task) =>
      task.status === "completed" &&
      task.verificationOutcome === undefined &&
      task.criteriaCoverage === "complete" &&
      task.findings !== undefined,
  );
}

function classifyReview(review: ReviewPilotJoinedReview): ReviewEligibility {
  if (!hasCompleteResults(review.completion)) return { kind: "incompleteResults" };
  if (review.findings.length === 0) {
    return { kind: "eligible", hits: { total: 0, byComparison: new Map() } };
  }
  const assessed = review.findings.filter((finding) => finding.assessment !== undefined);
  if (assessed.length === 0) return { kind: "unassessed" };
  if (assessed.length < review.findings.length) return { kind: "partiallyAssessed" };
  if (
    !review.findings.every(
      (finding) => finding.assessment !== undefined && isKnownUsefulness(finding.assessment),
    )
  ) {
    return { kind: "unknownUsefulness" };
  }
  return { kind: "eligible", hits: reviewHitCounts(review.findings) };
}

function excludedReviews(): { -readonly [K in keyof ReviewPilotExcludedReviews]: number } {
  return {
    missingCompletion: 0,
    incompleteResults: 0,
    unassessed: 0,
    partiallyAssessed: 0,
    unknownUsefulness: 0,
  };
}

/**
 * Summarize observed distinct relevant problems and per-Review yield. Only complete Reviews with
 * complete Criteria Coverage and known usefulness for every finding enter the yield denominator;
 * clean complete Reviews contribute zero hits. Linked duplicate groups count once per Review and
 * count in every comparison group that holds a useful finding, never only the first profile.
 */
export function summarizeReviewPilotUsefulness(input: {
  readonly starts: ReadonlyMap<string, ReviewPilotStartRecord>;
  readonly completions: ReadonlyMap<string, ReviewPilotCompletionRecord>;
  readonly joinedReviews: readonly ReviewPilotJoinedReview[];
}): ReviewPilotUsefulnessResult {
  const excluded = excludedReviews();
  let totalHits = 0;
  let totalReviews = 0;
  const groups = new Map<string, UsefulnessCounts>();
  const groupFor = (id: string): UsefulnessCounts => {
    let group = groups.get(id);
    if (!group) {
      group = { hits: 0, reviews: 0 };
      groups.set(id, group);
    }
    return group;
  };

  for (const review of input.joinedReviews) {
    const eligibility = classifyReview(review);
    if (eligibility.kind !== "eligible") {
      excluded[eligibility.kind]++;
      continue;
    }
    totalHits += eligibility.hits.total;
    totalReviews++;
    const taskGroups = new Set(
      review.completion.tasks.map((task) =>
        comparisonId(taskComparisonKey(task, review.completion)),
      ),
    );
    for (const id of taskGroups) groupFor(id).reviews++;
    for (const [id, hits] of eligibility.hits.byComparison) groupFor(id).hits += hits;
  }
  for (const executionId of input.starts.keys()) {
    if (!input.completions.has(executionId)) excluded.missingCompletion++;
  }

  return {
    total: {
      hits: totalHits,
      reviews: totalReviews,
      perReviewYield: rate(totalHits, totalReviews),
      excludedReviews: { ...excluded },
    },
    byComparison: new Map(
      [...groups].map(([id, counts]) => [
        id,
        {
          hits: counts.hits,
          reviews: counts.reviews,
          perReviewYield: rate(counts.hits, counts.reviews),
        },
      ]),
    ),
  };
}
