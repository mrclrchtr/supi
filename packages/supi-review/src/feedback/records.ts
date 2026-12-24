/** Custom session entry type for compact Finding Assessments. */
export const REVIEW_FEEDBACK_ENTRY_TYPE = "supi-review-feedback";

/** Version of the feedback record schema persisted in custom session entries. */
export const REVIEW_FEEDBACK_RECORD_VERSION = 1;

/** Agent judgment of one finding's correctness against Target Evidence. */
export const FINDING_CORRECTNESS = ["confirmed", "refuted", "uncertain", "unverified"] as const;
export type FindingCorrectness = (typeof FINDING_CORRECTNESS)[number];

/** Agent judgment of one finding's current relevance to the live checkout. */
export const FINDING_RELEVANCE = ["relevant", "no-longer-applicable", "unknown"] as const;
export type FindingRelevance = (typeof FINDING_RELEVANCE)[number];

/** Stable reference of one original finding in the Review's complete report. */
export interface FindingReference {
  taskId: string;
  /** Zero-based position in the task's original ordered findings. */
  findingPosition: number;
}

/** Omit executionId to reference another finding of the assessed Review. */
export interface DuplicateTarget extends FindingReference {
  executionId?: string;
}

/** One compact Finding Assessment with stable references and no finding text. */
export interface ReviewFindingAssessment extends FindingReference {
  correctness: FindingCorrectness;
  relevance: FindingRelevance;
  /** Obvious duplicate of another finding in the same Review or validated comparison. */
  duplicateOf?: DuplicateTarget;
}

/** One persisted feedback submission for a Review on the owning session branch. */
export interface ReviewFeedbackRecord {
  version: 1;
  kind: "review-feedback";
  executionId: string;
  /** ISO timestamp when this submission was recorded. */
  recordedAt: string;
  /** Canonical `provider/model-id` of the assessing Agent when known. */
  assessingModelId?: string;
  assessments: ReviewFindingAssessment[];
}

/** Stable map key for one finding reference. */
export function findingReferenceKey(reference: FindingReference): string {
  return `${reference.taskId}\u0000${reference.findingPosition}`;
}

/** Whether both references address the same original finding. */
export function sameFindingReference(left: FindingReference, right: FindingReference): boolean {
  return left.taskId === right.taskId && left.findingPosition === right.findingPosition;
}

/** Unambiguous text label of one original finding, as shown in reports and diagnostics. */
export function findingLabel(reference: FindingReference): string {
  return `${reference.taskId}#${reference.findingPosition}`;
}

/** Comma-separated labels of finding references in order. */
export function referenceList(references: readonly FindingReference[]): string {
  return references.map(findingLabel).join(", ");
}
