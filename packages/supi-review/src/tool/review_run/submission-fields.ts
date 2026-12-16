import { REVIEW_LIMITS } from "../../review-limits.ts";
import { normalizeRepositoryRelativePath, normalizeReviewPathArgument } from "../../review-path.ts";
import type {
  CriteriaCoverage,
  FindingCounts,
  ReviewFinding,
  ReviewLocation,
  ReviewSubmission,
} from "../../types.ts";

/** Raw submission fields before finding normalization. */
export type ReviewSubmissionInput = Omit<ReviewSubmission, "findings"> & {
  findings: Array<
    Omit<ReviewFinding, "location"> & {
      location?: Omit<ReviewLocation, "endLine"> & { endLine?: number };
    }
  >;
};

/** Normalized base fields shared by fresh and follow-up submissions. */
export interface NormalizedSubmissionFields {
  readonly summary: string;
  readonly criteriaCoverage: CriteriaCoverage;
  readonly findings: ReviewFinding[];
  readonly findingCounts: FindingCounts;
}

/** Whether a value is a non-array object record. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Trim required visible text and enforce its character limit with a labeled error. */
export function requireText(value: string, label: string, maxCharacters: number): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${label} must not be blank.`);
  if (normalized.length > maxCharacters) {
    throw new Error(
      `${label} must not exceed ${maxCharacters.toLocaleString("en-US")} characters.`,
    );
  }
  return normalized;
}

function countFindings(
  findings: Array<Pick<ReviewFinding, "blocksAcceptance" | "impact">>,
): FindingCounts {
  const counts: FindingCounts = {
    total: findings.length,
    blocking: 0,
    nonBlocking: 0,
    byImpact: { low: 0, medium: 0, high: 0 },
  };
  for (const finding of findings) {
    if (finding.blocksAcceptance) counts.blocking++;
    else counts.nonBlocking++;
    counts.byImpact[finding.impact]++;
  }
  return counts;
}

function normalizeCriteriaCoverage(coverage: CriteriaCoverage): CriteriaCoverage {
  if (!coverage) throw new Error("Review submissions must include criteria coverage.");
  const reason = ("reason" in coverage ? coverage.reason : undefined)?.trim();
  if (coverage.status === "complete") {
    // Tolerate a stray reason: reviewer models may treat the reason field as
    // required and include it even for complete coverage. The accepted
    // submission is complete with no reason.
    return { status: "complete" };
  }
  if (!reason) throw new Error("Incomplete criteria coverage needs a criteria coverage reason.");
  if (reason.length > REVIEW_LIMITS.criteriaCoverageReasonCharacters) {
    throw new Error(
      `Criteria coverage reason must not exceed ${REVIEW_LIMITS.criteriaCoverageReasonCharacters} characters.`,
    );
  }
  return { status: "incomplete", reason };
}

/** Normalize one submitted finding, including its ordered location line range. */
export function normalizeFinding(value: unknown, label: string): ReviewFinding {
  if (!isRecord(value)) throw new Error(`${label} must be an object.`);
  const finding = value as unknown as ReviewFinding;
  if (!Number.isFinite(finding.confidence) || finding.confidence < 0 || finding.confidence > 1) {
    throw new Error(`${label} confidence must be between 0 and 1.`);
  }
  if (finding.location) {
    if (!isRecord(finding.location)) {
      throw new Error(`${label} location must contain a valid ordered line range.`);
    }
    const endLine = finding.location.endLine ?? finding.location.startLine;
    if (
      !Number.isSafeInteger(finding.location.startLine) ||
      !Number.isSafeInteger(endLine) ||
      finding.location.startLine < 1 ||
      endLine < finding.location.startLine
    ) {
      throw new Error(`${label} location must contain a valid ordered line range.`);
    }
  }
  return {
    ...finding,
    title: requireText(finding.title, `${label} title`, REVIEW_LIMITS.findingTitleCharacters),
    description: requireText(
      finding.description,
      `${label} description`,
      REVIEW_LIMITS.findingDescriptionCharacters,
    ),
    location: finding.location
      ? {
          ...finding.location,
          endLine: finding.location.endLine ?? finding.location.startLine,
          path: normalizeRepositoryRelativePath(
            normalizeReviewPathArgument(
              requireText(
                finding.location.path,
                `${label} location path`,
                REVIEW_LIMITS.locationPathCharacters,
              ),
            ),
          ),
        }
      : undefined,
  };
}

/** Validate shared submission fields and derive finding counts without reordering findings. */
export function normalizeSubmissionFields(
  submission: ReviewSubmissionInput,
): NormalizedSubmissionFields {
  if (!Array.isArray(submission.findings)) {
    throw new Error("Review submissions must include a findings array.");
  }
  if (submission.findings.length > REVIEW_LIMITS.findingsPerTask) {
    throw new Error(`A review task may submit at most ${REVIEW_LIMITS.findingsPerTask} findings.`);
  }
  const findingCounts = countFindings(submission.findings);
  const criteriaCoverage = normalizeCriteriaCoverage(submission.criteriaCoverage);
  return {
    summary: requireText(submission.summary, "Review summary", REVIEW_LIMITS.summaryCharacters),
    criteriaCoverage,
    findings: submission.findings.map((finding, index) =>
      normalizeFinding(finding, `Finding ${index + 1}`),
    ),
    findingCounts,
  };
}
