import { recordDebugEvent } from "@mrclrchtr/supi-core/debug";
import type {
  ReviewerExtensionSetStatus,
  ReviewMode,
  ReviewProgress,
  ReviewTaskResult,
} from "../../types.ts";
import type { InstructionFileUsage } from "./instruction-usage.ts";

/** Lifecycle facts observed for one finished review task. */
export interface ReviewTaskDebugSummaryInput {
  taskId: string;
  mode: ReviewMode;
  targetTitle: string;
  packetBytes: number;
  durationMs: number;
  reviewerExtensionSetStatus: ReviewerExtensionSetStatus;
  /** Final observed child progress, when any was reported. */
  progress?: ReviewProgress;
  result: ReviewTaskResult;
  /** Engine-observed counts for indexed package instruction files. */
  instructionFileUsage?: InstructionFileUsage;
}

type ReviewDebugTokens = NonNullable<ReviewProgress["tokens"]>;

function tokensFromUsage(usage: ReviewTaskResult["usage"]): ReviewDebugTokens | undefined {
  if (!usage) return undefined;
  return {
    input: usage.input,
    output: usage.output,
    ...(usage.reasoning === undefined ? {} : { reasoning: usage.reasoning }),
    total: usage.totalTokens,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
  };
}

/**
 * Prefer observed progress totals and supplement only missing final reasoning usage.
 * This preserves live metrics while covering terminal paths without a progress update.
 */
function resolveDebugTokens(
  observed: ReviewProgress["tokens"],
  usage: ReviewTaskResult["usage"],
): ReviewDebugTokens | undefined {
  if (!observed) return tokensFromUsage(usage);
  const reasoning = usage?.reasoning;
  if (observed.reasoning !== undefined || reasoning === undefined) return observed;
  return { ...observed, reasoning };
}

function cacheHitRate(tokens: ReviewProgress["tokens"]): number | undefined {
  if (!tokens) return undefined;
  const cacheRead = tokens.cacheRead ?? 0;
  if (cacheRead === 0 && (tokens.cacheWrite ?? 0) === 0) return undefined;
  const denominator = cacheRead + tokens.input;
  return denominator > 0 ? Math.round((cacheRead / denominator) * 100) : undefined;
}

function assessmentSummary(result: ReviewTaskDebugSummaryInput["result"]) {
  if (result.status !== "completed") return { label: result.status, fields: {} };
  return result.assessment === "verification"
    ? {
        label: `partial verification: ${result.outcome}`,
        fields: { assessment: result.assessment, outcome: result.outcome },
      }
    : { label: result.verdict, fields: { verdict: result.verdict } };
}

/**
 * Record one compact per-task Review Debug Summary event.
 *
 * Contains only trustworthy lifecycle, usage, outcome, and capability metrics, plus engine-observed
 * counts for indexed instruction files: no repository evidence, paths, tool arguments, or
 * inspected-resource claims.
 */
export function recordReviewTaskDebugSummary(input: ReviewTaskDebugSummaryInput): void {
  const { result } = input;
  const diagnostics = "diagnostics" in result ? result.diagnostics : undefined;
  const observedTokens = input.progress?.tokens ?? diagnostics?.tokens;
  const tokens = resolveDebugTokens(observedTokens, result.usage);
  const hitRate = cacheHitRate(tokens);
  const assessment = assessmentSummary(result);
  const data = {
    taskId: input.taskId,
    mode: input.mode,
    targetTitle: input.targetTitle,
    modelId: result.modelId,
    packetBytes: input.packetBytes,
    durationMs: input.durationMs,
    status: result.status,
    requestedThinkingLevel: result.requestedThinkingLevel,
    effectiveThinkingLevel: result.effectiveThinkingLevel,
    reviewerExtensionSetStatus: input.reviewerExtensionSetStatus,
    ...assessment.fields,
    ...(result.status === "failed" ? { failureCode: result.failureCode } : {}),
    ...(result.status === "timeout" ? { timeoutMs: result.timeoutMs } : {}),
    turns: input.progress?.turns ?? diagnostics?.turns ?? 0,
    toolUses: input.progress?.toolUses ?? diagnostics?.toolUses ?? 0,
    toolErrors: input.progress?.toolErrors ?? 0,
    ...(tokens ? { usage: tokens } : {}),
    ...(hitRate !== undefined ? { cacheHitRate: hitRate } : {}),
    ...(input.instructionFileUsage ? { instructionFileUsage: input.instructionFileUsage } : {}),
    ...(result.capabilityWarnings
      ? { capabilityWarnings: result.capabilityWarnings.map((warning) => warning.message) }
      : {}),
  };
  recordDebugEvent({
    source: "supi-review",
    level: result.status === "completed" ? "info" : "warning",
    category: "review-task",
    message: `Review task ${input.taskId} ${assessment.label}`,
    data,
  });
}
