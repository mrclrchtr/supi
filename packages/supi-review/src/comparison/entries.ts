import { parseReviewFeedbackRecord } from "../feedback/record-validation.ts";
import { REVIEW_FEEDBACK_ENTRY_TYPE, type ReviewFeedbackRecord } from "../feedback/records.ts";
import { parseFrozenRecord, parsePilotRecord } from "../pilot/record-validation.ts";
import {
  REVIEW_PILOT_ENTRY_TYPE,
  REVIEW_PILOT_FROZEN_ENTRY_TYPE,
  type ReviewPilotCompletionRecord,
  type ReviewPilotFrozenRecord,
  type ReviewPilotStartRecord,
} from "../pilot/records.ts";
import { reportEntry, reusedKeys } from "./delivery.ts";

/** What one saved session entry records about a measured Review. */
export type ReviewEntry =
  | { readonly kind: "start"; readonly record: ReviewPilotStartRecord }
  | { readonly kind: "completion"; readonly record: ReviewPilotCompletionRecord }
  | { readonly kind: "frozen"; readonly record: ReviewPilotFrozenRecord }
  | { readonly kind: "feedback"; readonly record: ReviewFeedbackRecord }
  /** Complete collection of a Background Review. */
  | { readonly kind: "collection"; readonly executionId: string }
  /** Pilot entry that fails validation. Reports count it but never use it. */
  | { readonly kind: "invalid" };

// A raw JSONL property cannot impersonate a verified tool result.
const collection = Symbol("reviewDelivery");

/** Links and Review facts of one saved entry, without messages or other private content. */
export interface RetainedEntry {
  readonly id?: string;
  readonly parentId?: string | null;
  readonly type?: "custom";
  readonly customType?: string;
  readonly data?: unknown;
  readonly [collection]?: ReturnType<typeof deliveryFact>;
}

const REVIEW_ENTRY_TYPES: ReadonlySet<unknown> = new Set([
  REVIEW_PILOT_ENTRY_TYPE,
  REVIEW_PILOT_FROZEN_ENTRY_TYPE,
  REVIEW_FEEDBACK_ENTRY_TYPE,
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Store no text or checkpoint payloads in the pilot reader. */
function deliveryFact(entry: Record<string, unknown>) {
  const report = reportEntry(entry);
  if (!report || (report.toolName === "agent_result" && report.complete !== true)) return;
  return {
    executionId: report.executionId,
    background: report.toolName === "agent_result",
    reused: reusedKeys(report),
  };
}

function readDelivery(entry: Record<string, unknown>) {
  return collection in entry ? (entry as RetainedEntry)[collection] : deliveryFact(entry);
}

/** First complete delivery on this branch wins, even when it did not reuse feedback. */
export function branchDeliveries(entries: readonly unknown[]) {
  const deliveries = new Map<string, ReadonlySet<string>>();
  for (const entry of entries) {
    if (!isObject(entry)) continue;
    const delivery = readDelivery(entry);
    if (delivery && !deliveries.has(delivery.executionId))
      deliveries.set(delivery.executionId, delivery.reused);
  }
  return deliveries;
}

function readPilotRecord(data: unknown): ReviewEntry {
  const record = parsePilotRecord(data);
  if (!record) return { kind: "invalid" };
  return record.kind === "review-start"
    ? { kind: "start", record }
    : { kind: "completion", record };
}

/** Read one raw or retained session entry. Entries unrelated to measured Reviews are undefined. */
export function readReviewEntry(entry: unknown): ReviewEntry | undefined {
  if (!isObject(entry)) return undefined;
  if (entry.type === "custom") {
    if (entry.customType === REVIEW_PILOT_ENTRY_TYPE) return readPilotRecord(entry.data);
    if (entry.customType === REVIEW_PILOT_FROZEN_ENTRY_TYPE) {
      const record = parseFrozenRecord(entry.data);
      return record && { kind: "frozen", record };
    }
    if (entry.customType === REVIEW_FEEDBACK_ENTRY_TYPE) {
      const record = parseReviewFeedbackRecord(entry.data);
      return record && { kind: "feedback", record };
    }
  }
  const delivery = readDelivery(entry);
  return delivery?.background
    ? { kind: "collection", executionId: delivery.executionId }
    : undefined;
}

/** Reduce one entry to what {@link readReviewEntry} and branch links need. */
export function retainEntry(entry: unknown): RetainedEntry | undefined {
  if (!isObject(entry)) return undefined;
  const { id, parentId } = entry;
  const links = {
    ...(typeof id === "string" && { id }),
    ...((typeof parentId === "string" || parentId === null) && { parentId }),
  };
  if (entry.type === "custom" && REVIEW_ENTRY_TYPES.has(entry.customType)) {
    return {
      ...links,
      type: "custom",
      customType: entry.customType as string,
      ...("data" in entry && { data: entry.data }),
    };
  }
  const collected = deliveryFact(entry);
  return collected ? { ...links, [collection]: collected } : links;
}

/** Whether a retained entry carries a Review fact, not only a branch link. */
export function hasReviewFact(entry: RetainedEntry): boolean {
  return entry.type === "custom" || entry[collection] !== undefined;
}
