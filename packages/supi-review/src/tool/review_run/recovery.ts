import type {
  AgentRunContinuation,
  AgentRunContinuationContext,
  AgentRunContinuationEvent,
  AgentRunContinuationTurn,
} from "@mrclrchtr/supi-agent-runtime/api";
import { redactDebugData } from "@mrclrchtr/supi-core/debug";
import type { ReviewAuditTraceCollector } from "../../audit/review-audit.ts";
import {
  type ReviewPilotRecoveryAttemptObservation,
  type ReviewPilotRecoveryObservation,
  recoveryObservationStatus,
} from "../../pilot/records.ts";
import { REVIEW_LIMITS } from "../../review-limits.ts";
import { clampReviewThinkingLevel, type ReviewThinkingLevel } from "../../thinking.ts";
import type {
  ReviewerInvocation,
  ReviewSubmission,
  SubmissionRecovery,
  SubmissionRecoveryAttempt,
} from "../../types.ts";
import type { ReviewRecoveryTerminalState } from "./child-tools.ts";
import { hasTargetEvidence } from "./inspection.ts";

const RECOVERY_TOOLS = ["submit_review", "decline_review_recovery"] as const;
const RECOVERY_PROMPT = [
  "Only submit if retained Target Evidence supports the review. Otherwise decline.",
  "Use only the retained Reviewer Session history. Do not inspect more Target Evidence.",
  "Call submit_review with the final structured review, or call decline_review_recovery with a reason.",
  "You must call exactly one of these terminal tools.",
].join(" ");

interface ReviewRecoveryPolicyOptions {
  invocation: ReviewerInvocation;
  requestedThinkingLevel: ReviewThinkingLevel;
  submission: { value?: ReviewSubmission };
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
  result(): SubmissionRecovery | undefined {
    if (this.#attempts.length === 0) return undefined;
    const declineReason = normalizeDeclineReason(this.options.terminal.reason);
    return {
      status: this.#status(declineReason),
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
    if (!(await hasTargetEvidence(invocation, context.session.messages))) {
      const fallback = invocation.recoveryModel;
      if (
        context.nextTurn !== 1 ||
        this.#retry ||
        !fallback ||
        fallback.canonicalId === invocation.model.canonicalId
      )
        return undefined;
      this.#retry = {
        accepted: false,
        modelId: fallback.canonicalId,
        thinkingLevel: clampReviewThinkingLevel(
          fallback.model,
          this.options.requestedThinkingLevel,
        ),
      };
      terminal.canSubmit = (callId) => {
        const messages = context.session.messages;
        // A read requested alongside submit_review cannot have informed that submission.
        const submission = messages.findIndex(
          (message) =>
            message.role === "assistant" &&
            Array.isArray(message.content) &&
            message.content.some((block) => block?.type === "toolCall" && block.id === callId),
        );
        return hasTargetEvidence(
          invocation,
          submission < 0 ? messages : messages.slice(0, submission),
        );
      };
      this.#pendingAttempt = {
        turn: context.nextTurn,
        kind: "fresh-inspection",
        modelId: fallback.canonicalId,
      };
      return {
        prompt:
          "Start a fresh inspection of the original Review Task in this frozen workspace. Apply all original criteria. Ignore prior conclusions. Before submitting, use read on the saved target diff or a target file.",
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
  const normalized = [...reason]
    .map((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || (code >= 127 && code <= 159) ? " " : character;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return undefined;
  return redactDeclineSecrets(normalized).slice(0, REVIEW_LIMITS.recoveryDeclineReasonCharacters);
}

export function redactDeclineSecrets(value: string): string {
  const marker = "[REDACTED]";
  // biome-ignore lint/security/noSecrets: this is a secret-key-name matcher, not a secret.
  const secretName = "(?:token|password|passwd|secret|api[_-]?key|authorization|credential)";
  const keyed = new RegExp(
    `(\\b[A-Za-z0-9_]*${secretName}[A-Za-z0-9_]*\\b\\s*[:=]\\s*)(?:\\"[^\\"]*\\"|'[^']*'|\\S+)`,
    "gi",
  );
  const json = new RegExp(`(\\"${secretName}\\"\\s*:\\s*)\\"[^\\"]*\\"`, "gi");
  const bearer = /\bbearer\s+[A-Za-z0-9._~+/=-]+/gi;
  return redactDebugData(value)
    .replace(json, (_match, prefix: string) => `${prefix}"${marker}"`)
    .replace(keyed, (_match, prefix: string) => `${prefix}${marker}`)
    .replace(bearer, `Bearer ${marker}`);
}
