import type {
  AgentRunContinuation,
  AgentRunContinuationContext,
  AgentRunContinuationEvent,
  AgentRunContinuationTurn,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { ReviewAuditTraceCollector } from "../../audit/review-audit.ts";
import { sanitizeReviewFailureText } from "../../failure-text.ts";
import {
  type ReviewPilotRecoveryAttemptObservation,
  type ReviewPilotRecoveryObservation,
  recoveryObservationStatus,
} from "../../pilot/records.ts";
import { REVIEW_LIMITS } from "../../review-limits.ts";
import { clampReviewThinkingLevel, type ReviewThinkingLevel } from "../../thinking.ts";
import type {
  ReviewerInvocation,
  ReviewerSubmission,
  SubmissionRecovery,
  SubmissionRecoveryAttempt,
} from "../../types.ts";
import { transientInspectionFailure } from "./child-failures.ts";
import type { ReviewRecoveryTerminalState } from "./child-tools.ts";
import {
  CURRENT_TARGET_EVIDENCE_GUIDANCE,
  hasEvidenceBeforeSubmission,
  hasTargetEvidence,
} from "./inspection.ts";

const RECOVERY_TOOLS = ["submit_review", "decline_review_recovery"] as const;
/** Submission-only instructions must not enter resumed inspection history. */
export const RECOVERY_PROMPT = [
  "Only submit if retained Target Evidence supports the review. Otherwise decline.",
  "Use only the retained Reviewer Session history. Do not inspect more Target Evidence.",
  "Call submit_review with the final structured review, or call decline_review_recovery with a reason.",
  "You must call exactly one of these terminal tools.",
].join(" ");

function inspectionPrompt(invocation: ReviewerInvocation) {
  const scope = invocation.verification
    ? "Fix Verification in this frozen workspace, not a full reassessment."
    : "inspection of the original Review Task in this frozen workspace. Apply all original criteria.";
  return `Start a fresh ${scope} Ignore prior conclusions. Before submitting, establish current Target Evidence. ${CURRENT_TARGET_EVIDENCE_GUIDANCE}`;
}

interface ReviewRecoveryPolicyOptions {
  invocation: ReviewerInvocation;
  requestedThinkingLevel: ReviewThinkingLevel;
  submission: { value?: ReviewerSubmission };
  terminal: ReviewRecoveryTerminalState;
  trace?: () => ReviewAuditTraceCollector | undefined;
}

interface InspectionObservation {
  modelId: string;
  outcome: Exclude<SubmissionRecoveryAttempt["outcome"], "declined">;
}

/** Finite reviewer-specific policy implemented through the neutral Agent Run continuation seam. */
export class ReviewRecoveryPolicy {
  readonly continuation: AgentRunContinuation;
  readonly #attempts: SubmissionRecoveryAttempt[] = [];

  /** Only accepted inspection prompts can establish an interruption. */
  interrupted = false;

  #retry?: { modelId: string; thinkingLevel: ReviewThinkingLevel; accepted: boolean };
  #inspection?: InspectionObservation;
  #pendingAttempt?: {
    turn: number;
    kind: ReviewPilotRecoveryAttemptObservation["kind"];
    modelId: string;
  };

  /** Attribute a fresh inspection only once the fallback prompt was accepted. */
  get inspector() {
    return this.#retry?.accepted ? this.#retry : undefined;
  }

  constructor(private readonly options: ReviewRecoveryPolicyOptions) {
    const { invocation } = options;
    const secondModelId = invocation.recoveryModel?.canonicalId ?? invocation.recoveryModelId;
    const hasDistinctSecondModel =
      secondModelId !== undefined && secondModelId !== invocation.model.canonicalId;
    this.continuation = {
      maxTurns: hasDistinctSecondModel ? 2 : 1,
      resolveNext: (context) => this.#resolveNext(context),
      onEvent: (event) => this.#observeEvent(event),
      onTurn: (turn) => this.#observeTurn(turn),
    };
  }

  /** Return recovery provenance after the runtime reaches its terminal outcome. */
  result(interrupted = false): SubmissionRecovery | undefined {
    const { guardTrigger } = this.options.terminal;
    if (!guardTrigger && (interrupted || !this.#attempts.length)) return undefined;
    const pending = this.#pendingAttempt;
    if (interrupted)
      return {
        status: "interrupted",
        guardTrigger,
        attempts: [...this.#attempts],
        ...(pending?.kind === "submission-recovery" ? { pendingModelId: pending.modelId } : {}),
      };
    if (!this.#attempts.length) return { status: "not-started", guardTrigger, attempts: [] };
    const declineReason = normalizeDeclineReason(this.options.terminal.reason);
    return {
      status: this.#status(declineReason),
      ...(guardTrigger ? { guardTrigger } : {}),
      attempts: this.#attempts.map((attempt) => ({ ...attempt })),
      ...(declineReason ? { declineReason } : {}),
    };
  }

  /**
   * Recovery provenance for pilot measurement, including a turn that started but was interrupted
   * by cancellation or timeout before the runtime reported its turn outcome.
   */
  pilotObservation(): ReviewPilotRecoveryObservation | undefined {
    const attempts: ReviewPilotRecoveryAttemptObservation[] = [];
    if (this.#inspection) {
      attempts.push({
        kind: "fresh-inspection",
        modelId: this.#inspection.modelId,
        outcome: this.#inspection.outcome,
      });
    } else if (this.#pendingAttempt?.kind === "fresh-inspection") {
      attempts.push({
        kind: "fresh-inspection",
        modelId: this.#pendingAttempt.modelId,
        outcome: "no-terminal-output",
      });
    }
    for (const attempt of this.#attempts) {
      attempts.push({
        kind: "submission-recovery",
        modelId: attempt.modelId,
        outcome: attempt.outcome,
      });
    }
    if (this.#pendingAttempt?.kind === "submission-recovery") {
      attempts.push({
        kind: "submission-recovery",
        modelId: this.#pendingAttempt.modelId,
        outcome: "no-terminal-output",
      });
    }
    if (attempts.length === 0) return undefined;
    return { status: recoveryObservationStatus(attempts), attempts };
  }

  #status(
    declineReason = normalizeDeclineReason(this.options.terminal.reason),
  ): SubmissionRecovery["status"] {
    if (this.options.terminal.choice === "submitted" && this.options.submission.value) {
      return "succeeded";
    }
    return this.options.terminal.choice === "declined" && declineReason ? "declined" : "exhausted";
  }

  async #resolveNext(context: AgentRunContinuationContext) {
    const { invocation, terminal } = this.options;
    if (terminal.choice !== undefined) return undefined;
    if (context.nextTurn === 1 || this.inspector) {
      this.interrupted = transientInspectionFailure(context.session);
    }
    terminal.evidencePhase = "continuation";
    const inspected = await hasTargetEvidence(invocation, context.session.messages);
    // Guarded second opinions may submit, but a guard must never authorize fresh inspection.
    if (terminal.guardTrigger ? !inspected : invocation.submissionRecoveryEnabled === false) {
      if (!inspected) terminal.evidencePhase = "rejected";
      return undefined;
    }
    return this.#nextAttempt(context, inspected);
  }

  #nextAttempt(context: AgentRunContinuationContext, inspected: boolean) {
    const { invocation, terminal } = this.options;
    if (!inspected) {
      const fallback = invocation.recoveryModel;
      if (
        context.nextTurn !== 1 ||
        this.#retry ||
        !fallback ||
        fallback.canonicalId === invocation.model.canonicalId
      ) {
        terminal.evidencePhase = "rejected";
        return undefined;
      }
      this.#retry = {
        accepted: false,
        modelId: fallback.canonicalId,
        thinkingLevel: clampReviewThinkingLevel(
          fallback.model,
          this.options.requestedThinkingLevel,
        ),
      };
      terminal.canSubmit = (callId) =>
        hasEvidenceBeforeSubmission(invocation, context.session.messages, callId);
      this.#pendingAttempt = {
        turn: context.nextTurn,
        kind: "fresh-inspection",
        modelId: fallback.canonicalId,
      };
      return {
        prompt: inspectionPrompt(invocation),
        activeTools: context.session.getActiveToolNames(),
        thinkingLevel: this.#retry.thinkingLevel,
        model: { modelId: fallback.canonicalId, value: fallback.model },
      };
    }
    if (context.nextTurn === 1 || this.inspector) {
      this.#pendingAttempt = {
        turn: context.nextTurn,
        kind: "submission-recovery",
        modelId: this.#retry?.accepted ? this.#retry.modelId : invocation.model.canonicalId,
      };
      return {
        prompt: RECOVERY_PROMPT,
        activeTools: RECOVERY_TOOLS,
        thinkingLevel: "low" as const,
      };
    }
    if (context.nextTurn !== 2) return undefined;
    const requestedModelId = invocation.recoveryModel?.canonicalId ?? invocation.recoveryModelId;
    if (!requestedModelId || requestedModelId === invocation.model.canonicalId) {
      return undefined;
    }
    this.#pendingAttempt = {
      turn: context.nextTurn,
      kind: "submission-recovery",
      modelId: requestedModelId,
    };
    return {
      prompt: RECOVERY_PROMPT,
      activeTools: RECOVERY_TOOLS,
      thinkingLevel: "low" as const,
      model: {
        modelId: requestedModelId,
        ...(invocation.recoveryModel ? { value: invocation.recoveryModel.model } : {}),
      },
    };
  }

  #observeStartedTurn(event: AgentRunContinuationEvent): void {
    if (event.type === "turn-start") {
      this.#pendingAttempt = {
        turn: event.turn,
        kind: this.#retry && event.turn === 1 ? "fresh-inspection" : "submission-recovery",
        modelId: event.modelId,
      };
    } else if (event.type === "turn-end" && this.#pendingAttempt?.turn === event.turn) {
      this.#pendingAttempt = undefined;
    }
  }

  #observeEvent(event: AgentRunContinuationEvent): void {
    this.#observeStartedTurn(event);
    const trace = this.options.trace?.();
    if (!trace) return;
    if (event.type === "turn-start") {
      trace.markRecovery({
        type: this.#retry && event.turn === 1 ? "inspection_retry_start" : "recovery_turn_start",
        modelId: event.modelId,
      });
      return;
    }
    if (event.type === "model-switch") {
      trace.markRecovery({
        type: event.success ? "model_switch_succeeded" : "model_switch_failed",
        modelId: event.modelId,
      });
      return;
    }
    trace.markRecovery({
      type: this.#retry && event.turn === 1 ? "inspection_retry_end" : "recovery_turn_end",
      modelId: event.modelId,
      outcome: this.#terminalOutcome(event.outcome),
    });
  }

  #terminalOutcome(
    outcome: AgentRunContinuationTurn["outcome"],
  ): SubmissionRecoveryAttempt["outcome"] {
    if (outcome === "model-switch-failed") return "model-switch-failed";
    if (outcome === "provider-failed") return "provider-failed";
    if (this.options.terminal.choice === "submitted" && this.options.submission.value) {
      return "submitted";
    }
    if (this.options.terminal.choice === "declined" && this.options.terminal.reason) {
      return "declined";
    }
    return "no-terminal-output";
  }

  #observeTurn(turn: AgentRunContinuationTurn): void {
    if (this.#pendingAttempt?.turn === turn.turn) this.#pendingAttempt = undefined;
    const outcome = this.#terminalOutcome(turn.outcome);
    if (this.#retry && turn.turn === 1) {
      this.#retry.accepted = turn.promptAccepted;
      this.#inspection = {
        modelId: turn.modelId,
        outcome: outcome === "declined" ? "no-terminal-output" : outcome,
      };
      delete this.options.terminal.canSubmit;
      return;
    }
    this.#attempts.push({
      modelId: turn.modelId,
      outcome,
      ...(turn.usage ? { usage: turn.usage } : {}),
    });
  }
}

/** Normalize, bound, and redact a parent-facing recovery decline reason. */
export function normalizeDeclineReason(reason: string | undefined): string | undefined {
  if (!reason) return undefined;
  const normalized = sanitizeReviewFailureText(reason).replace(/\s+/g, " ");
  return normalized.slice(0, REVIEW_LIMITS.recoveryDeclineReasonCharacters) || undefined;
}
