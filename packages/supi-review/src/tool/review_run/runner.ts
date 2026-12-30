import { randomUUID } from "node:crypto";
import {
  type AgentRunDisplayMetadata,
  type AgentRunSessionView,
  createDebugAgentRunRetrospective,
  createEarlyCancellationDiagnostics,
} from "@mrclrchtr/supi-agent-runtime/api";
import { HEADLESS_INSPECTION_TOOL_NAMES } from "@mrclrchtr/supi-code-intelligence/headless";
import {
  type ReviewAuditRecordInput,
  ReviewAuditTraceCollector,
} from "../../audit/review-audit.ts";
import { summarizeReviewSnapshot } from "../../git.ts";
import type { ReviewPilotRecoveryObservation } from "../../pilot/records.ts";
import { clampReviewThinkingLevel, REVIEWER_DEFAULT_THINKING_LEVEL } from "../../thinking.ts";
import type {
  ReviewerCapabilityWarning,
  ReviewerExtensionSetStatus,
  ReviewerInvocation,
  ReviewerRunResult,
  ReviewerSubmission,
  ReviewSubmission,
} from "../../types.ts";
import { providerFailureReason, withFailureReason } from "./child-failures.ts";
import { runIsolatedChild } from "./child-session.ts";
import {
  createReviewRecoveryDeclineTool,
  createReviewSubmissionTool,
  type ReviewRecoveryTerminalState,
} from "./child-tools.ts";
import { hasEvidenceBeforeSubmission } from "./inspection.ts";
import { captureInspectionResume, inspectionResumePrompt } from "./inspection-resume.ts";
import { InstructionFileUsageObserver } from "./instruction-usage.ts";
import { traceSubmission } from "./provider-trace.ts";
import { ReviewRecoveryPolicy } from "./recovery.ts";
import { normalizeReviewSubmission } from "./submission.ts";
import { reviewerPrompts } from "./system-prompt.ts";

/** Investigation tools; Submission Recovery replaces these with its terminal tools only. */
function investigationTools(
  invocation: ReviewerInvocation,
  webTools: readonly string[],
  submitName: string,
): string[] {
  return [
    "read",
    "bash",
    "grep",
    "find",
    "ls",
    ...HEADLESS_INSPECTION_TOOL_NAMES,
    ...webTools,
    submitName,
    ...(invocation.reviewerCodemodeEnabled ? ["codemode"] : []),
  ];
}

function reviewerRunDisplay(
  invocation: ReviewerInvocation,
  thinkingLevel: AgentRunDisplayMetadata["thinkingLevel"],
  tools: readonly string[],
): AgentRunDisplayMetadata & { readonly runKey: string; readonly batchId: string } {
  return {
    runKey: invocation.runKey ?? randomUUID(),
    batchId: invocation.runGroupId ?? randomUUID(),
    taskId: invocation.task.id,
    kind: "Reviewer",
    label: `${invocation.task.mode} ${invocation.verification ? "verification" : "review"}`,
    cwd: invocation.cwd,
    modelId: invocation.model.canonicalId,
    thinkingLevel,
    tools,
    taskDescription: `Inspection-only Review Task in ${invocation.task.mode} mode.`,
    display: { target: invocation.snapshot.title },
    startedAt: Date.now(),
  };
}

function auditOutcome(result: ReviewerRunResult): ReviewAuditRecordInput["outcome"] {
  if (result.kind === "success" && result.value.assessment === "verification") {
    return { kind: result.kind, verificationOutcome: result.value.outcome };
  }
  if (result.kind === "failed") return { kind: result.kind, failureCode: result.failureCode };
  if (result.kind === "timeout") return { kind: result.kind, timeoutMs: result.timeoutMs };
  return { kind: result.kind };
}

interface ReviewerSessionObservation {
  reviewerExtensionSetStatus: ReviewerExtensionSetStatus;
  warnings: ReviewerCapabilityWarning[];
  trace?: ReviewAuditTraceCollector;
  capturedReplay?: ReturnType<ReviewAuditTraceCollector["snapshot"]>;
  unsubscribe?: () => void;
  /** Counts use of indexed package instruction files for the Review Debug Summary. */
  instructionUsage?: InstructionFileUsageObserver;
}

/** Result fields the session observation contributes. */
function observedResultFields(
  observation: ReviewerSessionObservation,
): Pick<
  ReviewerRunResult,
  "reviewerExtensionSetStatus" | "capabilityWarnings" | "instructionFileUsage"
> {
  return {
    reviewerExtensionSetStatus: observation.reviewerExtensionSetStatus,
    ...(observation.warnings.length > 0 ? { capabilityWarnings: observation.warnings } : {}),
    ...(observation.instructionUsage
      ? { instructionFileUsage: observation.instructionUsage.snapshot() }
      : {}),
  };
}

/** Count how the Reviewer reaches indexed instruction files; returns the unsubscribe. */
function observeInstructionUsage(
  created: AgentRunSessionView,
  invocation: ReviewerInvocation,
  observation: ReviewerSessionObservation,
): (() => void) | undefined {
  const indexed = invocation.indexedInstructionPaths ?? [];
  if (indexed.length === 0) return undefined;
  const usage = new InstructionFileUsageObserver(indexed, invocation.cwd);
  observation.instructionUsage = usage;
  return created.subscribe((event) => usage.observe(event));
}

function observeReviewerSession(
  created: AgentRunSessionView,
  invocation: ReviewerInvocation,
  observation: ReviewerSessionObservation,
  pilot?: ReviewerRecoveryObservation,
): (() => void) | undefined {
  pilot?.onSessionCreated?.(invocation.timeoutMs);
  if (invocation.audit) {
    observation.trace = new ReviewAuditTraceCollector(Date.now, () => created.systemPrompt);
    observation.unsubscribe = created.subscribe((event) => observation.trace?.observe(event));
  }
  const active = new Set(created.getActiveToolNames());
  const missingCapabilities = [
    ...(HEADLESS_INSPECTION_TOOL_NAMES.every((name) => active.has(name))
      ? []
      : ["Headless Code Intelligence"]),
    ...(invocation.reviewerCodemodeEnabled && !active.has("codemode") ? ["codemode"] : []),
  ];
  if (missingCapabilities.length === 0) {
    observation.reviewerExtensionSetStatus = "active";
  } else {
    observation.reviewerExtensionSetStatus = "degraded";
    observation.warnings.push({
      message: `${missingCapabilities.join(" and ")} unavailable; the Reviewer continued with its other permitted tools.`,
    });
  }
  const stopUsage = observeInstructionUsage(created, invocation, observation);
  if (!invocation.audit || !observation.trace) return stopUsage;
  return () => {
    observation.capturedReplay ??= observation.trace?.snapshot(created);
    observation.unsubscribe?.();
    observation.unsubscribe = undefined;
    stopUsage?.();
  };
}

function reviewerRetrospective(
  invocation: ReviewerInvocation,
  display: ReturnType<typeof reviewerRunDisplay>,
) {
  return invocation.registry && invocation.retrospectiveEnabled !== false
    ? createDebugAgentRunRetrospective({
        source: "supi-review",
        runKey: display.runKey,
        batchId: display.batchId,
        taskId: display.taskId,
        label: display.label,
        cwd: invocation.snapshot.repositoryRoot,
      })
    : undefined;
}

/** Internal pilot sink for session, reminder and recovery observations omitted from the caller contract. */
export interface ReviewerRecoveryObservation {
  /** Distinguish actual session creation from preparation and task dispatch. */
  onSessionCreated?: (timeoutMs?: number) => void;
  /** Only invoked when the reminder actually enters the reviewer conversation. */
  onReminderDelivered?: (elapsedMs: number) => void;
  recovery?: ReviewPilotRecoveryObservation;
}

function submissionNormalization(invocation: ReviewerInvocation) {
  return invocation.reconciliation ? { reconciliation: invocation.reconciliation } : {};
}

/** Both assessment scopes share a single terminal state across investigation and recovery. */
function reviewerTools(
  invocation: ReviewerInvocation,
  session: () => AgentRunSessionView | undefined,
) {
  if (invocation.verification) {
    return invocation.verification.submissionTools(
      () => session()?.messages ?? [],
      invocation.signal,
    );
  }
  const submission: { value?: ReviewSubmission } = {};
  const terminal: ReviewRecoveryTerminalState = {};
  if (invocation.context) {
    terminal.requiresCurrentEvidence = async (id) => {
      const active = session();
      return active ? hasEvidenceBeforeSubmission(invocation, active.messages, id) : true;
    };
  }
  return {
    submission,
    terminal,
    tool: createReviewSubmissionTool(submission, terminal, submissionNormalization(invocation)),
    decline: createReviewRecoveryDeclineTool(terminal),
  };
}

async function withReviewerAudit(input: {
  readonly invocation: ReviewerInvocation;
  readonly observation: ReviewerSessionObservation;
  readonly session: AgentRunSessionView;
  readonly protocolPrompt: string;
  readonly result: ReviewerRunResult;
}): Promise<ReviewerRunResult> {
  const { invocation, observation, session, protocolPrompt, result } = input;
  if (!invocation.audit || !observation.trace) return result;
  try {
    const replay = observation.capturedReplay
      ? {
          ...observation.capturedReplay,
          trace: {
            ...observation.capturedReplay.trace,
            ...(result.usage ? { usage: result.usage } : {}),
          },
        }
      : observation.trace.snapshot(session, result.usage);
    const audit = await invocation.audit.store.create({
      task: invocation.task,
      modelId: invocation.model.canonicalId,
      thinkingLevel: result.effectiveThinkingLevel,
      requestedThinkingLevel: result.requestedThinkingLevel,
      protocolPrompt,
      packet: invocation.prompt,
      packetHash: invocation.packetHash,
      snapshot: summarizeReviewSnapshot(invocation.snapshot),
      workspaceReceipt: invocation.audit.workspaceReceipt,
      outcome: auditOutcome(result),
      ...replay,
    });
    return { ...result, audit };
  } catch {
    return result;
  }
}

function resumeUnavailable(invocation: ReviewerInvocation) {
  if (invocation.resume) return "No new usable inspection context. Retry the original resume.";
  return invocation.projectTrusted
    ? "No usable inspection context survived the interruption. Start a fresh review."
    : "Saving an interrupted inspection requires a trusted project. Start a fresh review.";
}

/** Run one caller-defined task in an isolated Inspection-only Reviewer Session. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: review, recovery, and continuous audit stay in one adapter lifecycle.
export async function runReviewer(
  invocation: ReviewerInvocation,
  recoveryObservation?: ReviewerRecoveryObservation,
): Promise<ReviewerRunResult> {
  const requestedThinkingLevel =
    invocation.requestedThinkingLevel ?? REVIEWER_DEFAULT_THINKING_LEVEL;
  const effectiveThinkingLevel =
    invocation.effectiveThinkingLevel ??
    clampReviewThinkingLevel(invocation.model.model, requestedThinkingLevel);
  if (invocation.signal?.aborted) {
    return {
      kind: "canceled",
      modelId: invocation.model.canonicalId,
      requestedThinkingLevel,
      effectiveThinkingLevel,
      reviewerExtensionSetStatus: "unobserved",
      diagnostics: createEarlyCancellationDiagnostics(),
    };
  }
  let session: AgentRunSessionView | undefined;
  let providerReason: string | undefined;
  const { submission, terminal, tool, decline } = reviewerTools(invocation, () => session);
  const observation: ReviewerSessionObservation = {
    reviewerExtensionSetStatus: "unobserved",
    warnings: [],
  };
  const webTools = invocation.reviewerWebTools?.toolNames ?? [];
  const originalTools = investigationTools(invocation, webTools, tool.name);
  const runDisplay = reviewerRunDisplay(invocation, effectiveThinkingLevel, originalTools);
  const retrospective = reviewerRetrospective(invocation, runDisplay);
  const prompts = reviewerPrompts(invocation, Boolean(retrospective), webTools);
  const recovery = new ReviewRecoveryPolicy({
    invocation,
    requestedThinkingLevel,
    submission,
    terminal,
    trace: () => observation.trace,
  });

  const outcome = await runIsolatedChild<ReviewerSubmission>({
    cwd: invocation.cwd,
    ...(invocation.context ? { context: invocation.context } : {}),
    ...(invocation.captureContext ? { captureContext: true } : {}),
    ...(invocation.providerAuthority ? { providerAuthority: invocation.providerAuthority } : {}),
    ...(invocation.reviewerCodemodeEnabled && invocation.authorizedAuxiliaryModels
      ? { authorizedAuxiliaryModels: invocation.authorizedAuxiliaryModels }
      : {}),
    ...prompts,
    model: invocation.model.model,
    thinkingLevel: effectiveThinkingLevel,
    timeoutMs: invocation.timeoutMs,
    onReminderDelivered: recoveryObservation?.onReminderDelivered,
    prompt: invocation.resume
      ? inspectionResumePrompt(invocation.resume, invocation.prompt)
      : invocation.prompt,
    signal: invocation.signal,
    tools: [...originalTools, decline.name],
    initialActiveTools: originalTools,
    customTools: [tool, decline],
    holder: submission,
    declineHolder: terminal,
    continuation: recovery.continuation,
    ...(retrospective ? { retrospective } : {}),
    ...(invocation.recoveryModel
      ? { authorizedContinuationModels: [invocation.recoveryModel.model] }
      : {}),
    ...(invocation.registry ? { registry: invocation.registry } : {}),
    headlessInspection: true,
    knownInstructionPaths: invocation.knownInstructionPaths,
    inspectionConfig: invocation.inspectionConfig,
    codemode: invocation.reviewerCodemodeEnabled ?? false,
    webTools: invocation.reviewerWebTools,
    projectTrusted: invocation.projectTrusted ?? false,
    runDisplay,
    displayResult: (result) => {
      if (result.kind === "failed") return { failureCode: result.failureCode };
      if (result.kind !== "success") return {};
      const submission =
        result.value.assessment === "verification"
          ? result.value
          : normalizeReviewSubmission(
              result.value as Parameters<typeof normalizeReviewSubmission>[0],
              submissionNormalization(invocation),
            );
      return {
        finalText: submission.summary,
        display: {
          target: invocation.snapshot.title,
          ...("assessment" in submission && submission.assessment === "verification"
            ? { outcome: `partial verification: ${submission.outcome.replaceAll("_", " ")}` }
            : { verdict: submission.verdict }),
          findingCount: submission.findingCounts.total,
          blockingFindingCount: submission.findingCounts.blocking,
        },
      };
    },
    onSessionCreated: (created) => {
      session = created;
      const stop = observeReviewerSession(created, invocation, observation, recoveryObservation);
      return () => {
        stop?.();
        // The runtime deactivates the view immediately after observer cleanup.
        if (!submission.value) providerReason = providerFailureReason(created);
      };
    },
    onProgress: invocation.onProgress,
  });
  const stopped = outcome.kind === "canceled" || outcome.kind === "timeout";
  const submissionRecovery = recovery.result(stopped);
  const guardExhausted = terminal.guardTrigger && submissionRecovery?.status === "exhausted";
  const attempts = recovery.pilotObservation();
  if (recoveryObservation) recoveryObservation.recovery = attempts;
  traceSubmission(runDisplay, invocation, terminal, { outcome: outcome.kind, recovery: attempts });
  const result: ReviewerRunResult = {
    ...withFailureReason(outcome, terminal, providerReason),
    modelId: recovery.inspector?.modelId ?? invocation.model.canonicalId,
    requestedThinkingLevel,
    effectiveThinkingLevel: recovery.inspector?.thinkingLevel ?? effectiveThinkingLevel,
    ...observedResultFields(observation),
    ...(submissionRecovery ? { submissionRecovery } : {}),
  };
  const interruptedFailure = outcome.kind === "failed" && (recovery.interrupted || guardExhausted);
  if (stopped || (interruptedFailure && !invocation.signal?.aborted)) {
    const interruption = invocation.projectTrusted
      ? captureInspectionResume(invocation, outcome.context)
      : undefined;
    if (interruption) result.interruption = interruption;
    else result.resumeUnavailable = resumeUnavailable(invocation);
  }
  if (!invocation.audit || !session || !observation.trace) return result;
  return withReviewerAudit({ invocation, observation, session, ...prompts, result });
}
