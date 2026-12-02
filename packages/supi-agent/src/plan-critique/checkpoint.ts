import { randomUUID } from "node:crypto";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { AgentRunContext } from "@mrclrchtr/supi-agent-runtime/api";
import { contextDelta, extendContext } from "../agent-run-context.ts";

/** Custom entry type of a Plan Critic Checkpoint in the containing session. */
export const PLAN_CRITIC_CHECKPOINT_TYPE = "supi-plan-critic-checkpoint";

const CHECKPOINT_VERSION = 1;
const MAX_ID_LENGTH = 128;

/**
 * Child context saved with one delivered Plan Critique: only the entries its run added to the
 * conversation it continued, which `parentCheckpointId` names (`null` for a new Plan Critic).
 */
export interface PlanCriticCheckpoint {
  readonly version: 1;
  readonly checkpointId: string;
  readonly parentCheckpointId: string | null;
  readonly entries: readonly SessionEntry[];
  readonly leafId: string | null;
}

/** The Plan Critic a new Plan Critique continues: the latest checkpoint's conversation. */
export type SavedPlanCritic =
  | { readonly kind: "none" }
  | { readonly kind: "saved"; readonly checkpointId: string; readonly context: AgentRunContext }
  | { readonly kind: "invalid" };

/** A saved Plan Critic that a Plan Critique continues. */
export type ContinuedPlanCritic = Extract<SavedPlanCritic, { kind: "saved" }>;

/**
 * Build the checkpoint of a delivered Plan Critique, or `undefined` when the run captured no
 * new valid context.
 */
export function createPlanCriticCheckpoint(
  context: AgentRunContext | undefined,
  continued: ContinuedPlanCritic | undefined,
): PlanCriticCheckpoint | undefined {
  const delta = contextDelta(context, continued?.context);
  if (!delta) return undefined;
  return {
    version: CHECKPOINT_VERSION,
    checkpointId: randomUUID(),
    parentCheckpointId: continued?.checkpointId ?? null,
    entries: delta.entries,
    leafId: delta.leafId,
  };
}

/**
 * Read the Plan Critic of the latest checkpoint on the raw active branch. A checkpoint continues
 * the checkpoint before it, or starts a new chain; a record that does neither, or whose data is
 * invalid, leaves the latest Plan Critic unusable until a new chain starts.
 */
export function readSavedPlanCritic(branch: readonly SessionEntry[]): SavedPlanCritic {
  let latest: SavedPlanCritic = { kind: "none" };
  for (const entry of branch) {
    if (entry.type !== "custom" || entry.customType !== PLAN_CRITIC_CHECKPOINT_TYPE) continue;
    latest = continueChain(latest, entry.data);
  }
  return latest;
}

function continueChain(latest: SavedPlanCritic, data: unknown): SavedPlanCritic {
  const record = validateCheckpoint(data);
  if (!record) return { kind: "invalid" };
  let base: AgentRunContext | undefined;
  if (record.parentCheckpointId !== null) {
    if (latest.kind !== "saved" || latest.checkpointId !== record.parentCheckpointId) {
      return { kind: "invalid" };
    }
    base = latest.context;
  }
  try {
    return {
      kind: "saved",
      checkpointId: record.checkpointId,
      context: extendContext(base, record),
    };
  } catch {
    return { kind: "invalid" };
  }
}

function validateCheckpoint(value: unknown): PlanCriticCheckpoint | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const valid =
    raw.version === CHECKPOINT_VERSION &&
    isId(raw.checkpointId) &&
    (raw.parentCheckpointId === null || isId(raw.parentCheckpointId)) &&
    Array.isArray(raw.entries) &&
    raw.entries.length > 0 &&
    (raw.leafId === null || typeof raw.leafId === "string");
  return valid ? (raw as unknown as PlanCriticCheckpoint) : undefined;
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH;
}
