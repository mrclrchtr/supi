import { randomUUID } from "node:crypto";
import {
  type AgentRunDisplayMetadata,
  type AgentRunSessionView,
  createDebugAgentRunRetrospective,
  createEarlyCancellationDiagnostics,
} from "@mrclrchtr/supi-agent-runtime/api";
import { HEADLESS_INSPECTION_TOOL_NAMES } from "@mrclrchtr/supi-code-intelligence/headless";
import { ReviewAuditTraceCollector } from "../../audit/review-audit.ts";
import { summarizeReviewSnapshot } from "../../git.ts";
import type { ReviewPilotRecoveryObservation } from "../../pilot/records.ts";
import { clampReviewThinkingLevel, REVIEWER_DEFAULT_THINKING_LEVEL } from "../../thinking.ts";
import type {
  ChildRunOutcome,
  ReviewerCapabilityWarning,
  ReviewerExtensionSetStatus,
  ReviewerInvocation,
  ReviewerRunResult,
  ReviewSubmission,
} from "../../types.ts";
import { runIsolatedChild } from "./child-session.ts";
import {
  createReviewRecoveryDeclineTool,
  createReviewSubmissionTool,
  type ReviewRecoveryTerminalState,
} from "./child-tools.ts";
import {
  hasEvidenceBeforeSubmission,
  MISSING_TARGET_EVIDENCE_FAILURE_REASON,
} from "./inspection.ts";
import { InstructionFileUsageObserver } from "./instruction-usage.ts";
import { ReviewRecoveryPolicy } from "./recovery.ts";
import { normalizeReviewSubmission } from "./submission.ts";
import { buildReviewerSystemPrompt } from "./system-prompt.ts";

const REVIEWER_INSPECTION_TOOLS = [
  "read",
  "bash",
  "grep",
  "find",
  "ls",
  ...HEADLESS_INSPECTION_TOOL_NAMES,
];

/** Investigation tools; Submission Recovery replaces these with its terminal tools only. */
function investigationTools(
  invocation: ReviewerInvocation,
  webTools: readonly string[],
  submitName: string,
): string[] {
  return [
    ...REVIEWER_INSPECTION_TOOLS,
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
    label: `${invocation.task.mode} review`,
    cwd: invocation.cwd,
    modelId: invocation.model.canonicalId,
    thinkingLevel,
    tools,
    taskDescription: `Inspection-only Review Task in ${invocation.task.mode} mode.`,
    display: { target: invocation.snapshot.title },
    startedAt: Date.now(),
  };
}

function auditOutcome(result: ReviewerRunResult): {
  kind: string;
  failureCode?: string;
  timeoutMs?: number;
} {
  if (result.kind === "failed") return { kind: result.kind, failureCode: result.failureCode };
  if (result.kind === "timeout") return { kind: result.kind, timeoutMs: result.timeoutMs };
  return { kind: result.kind };
}

function withEvidenceFailureReason(
  outcome: ChildRunOutcome<ReviewSubmission>,
  missingEvidenceFailure: boolean,
): ChildRunOutcome<ReviewSubmission> {
  if (
    !missingEvidenceFailure ||
    outcome.kind !== "failed" ||
    outcome.failureCode === "session-creation-failed"
  )
    return outcome;
  return { ...outcome, failureReason: MISSING_TARGET_EVIDENCE_FAILURE_REASON };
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
): (() => void) | undefined {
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
  return invocation.registry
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

/** Internal pilot observation sink for recovery provenance that the caller contract omits. */
export interface ReviewerRecoveryObservation {
  recovery?: ReviewPilotRecoveryObservation;
}

function reviewerProtocolPrompt(
  invocation: ReviewerInvocation,
  retrospective: ReturnType<typeof reviewerRetrospective>,
  webTools: readonly string[],
): string {
  return buildReviewerSystemPrompt(
    invocation.dependencyBootstrapConfigured,
    invocation.reviewerCodemodeEnabled,
    Boolean(retrospective),
    webTools,
    invocation.cwd,
    Boolean(invocation.context),
    Boolean(invocation.reconciliation?.targets.length),
  );
}

function submissionNormalization(invocation: ReviewerInvocation) {
  return invocation.reconciliation ? { reconciliation: invocation.reconciliation } : {};
}

/** Require current Target Evidence for direct follow-up submissions. */
function recoveryTerminalState(
  invocation: ReviewerInvocation,
  currentSession: () => AgentRunSessionView | undefined,
): ReviewRecoveryTerminalState {
  if (!invocation.context) return {};
  return {
    requiresCurrentEvidence: async (callId: string) => {
      const active = currentSession();
      return active ? hasEvidenceBeforeSubmission(invocation, active.messages, callId) : true;
    },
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

/** Run one caller-defined task in an isolated Inspection-only Reviewer Session. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: review, recovery, and continuous audit stay in one adapter lifecycle.
export async function runReviewer(
  invocation: ReviewerInvocation,
  recoveryObservation?: ReviewerRecoveryObservation,
): Promise<ReviewerRunResult> {
  const requestedThinkingLevel =
    invocation.requestedThinkingLevel ?? REVIEWER_DEFAULT_THINKING_LEVEL;
  const effectiveThinkingLevel = clampReviewThinkingLevel(
    invocation.model.model,
    requestedThinkingLevel,
  );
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
  const holder: { value?: ReviewSubmission } = {};
  let session: AgentRunSessionView | undefined;
  const recoveryTerminal = recoveryTerminalState(invocation, () => session);
  const submit = createReviewSubmissionTool(
    holder,
    recoveryTerminal,
    submissionNormalization(invocation),
  );
  const decline = createReviewRecoveryDeclineTool(recoveryTerminal);
  const observation: ReviewerSessionObservation = {
    reviewerExtensionSetStatus: "unobserved",
    warnings: [],
  };
  const webTools = invocation.reviewerWebTools?.toolNames ?? [];
  const originalTools = investigationTools(invocation, webTools, submit.name);
  const runDisplay = reviewerRunDisplay(invocation, effectiveThinkingLevel, originalTools);
  const retrospective = reviewerRetrospective(invocation, runDisplay);
  const protocolPrompt = reviewerProtocolPrompt(invocation, retrospective, webTools);
  const recovery = new ReviewRecoveryPolicy({
    invocation,
    requestedThinkingLevel,
    submission: holder,
    terminal: recoveryTerminal,
    trace: () => observation.trace,
  });

  const outcome = await runIsolatedChild<ReviewSubmission>({
    cwd: invocation.cwd,
    ...(invocation.context ? { context: invocation.context } : {}),
    ...(invocation.captureContext ? { captureContext: true } : {}),
    ...(invocation.providerAuthority ? { providerAuthority: invocation.providerAuthority } : {}),
    ...(invocation.reviewerCodemodeEnabled && invocation.authorizedAuxiliaryModels
      ? { authorizedAuxiliaryModels: invocation.authorizedAuxiliaryModels }
      : {}),
    protocolPrompt,
    model: invocation.model.model,
    thinkingLevel: effectiveThinkingLevel,
    timeoutMs: undefined,
    prompt: invocation.prompt,
    signal: invocation.signal,
    tools: [...originalTools, decline.name],
    initialActiveTools: originalTools,
    customTools: [submit, decline],
    holder,
    declineHolder: recoveryTerminal,
    continuation: recovery.continuation,
    ...(retrospective ? { retrospective } : {}),
    ...(invocation.recoveryModel
      ? { authorizedContinuationModels: [invocation.recoveryModel.model] }
      : {}),
    ...(invocation.registry ? { registry: invocation.registry } : {}),
    headlessInspection: true,
    knownInstructionPaths: invocation.knownInstructionPaths,
    codemode: invocation.reviewerCodemodeEnabled ?? false,
    webTools: invocation.reviewerWebTools,
    projectTrusted: invocation.projectTrusted ?? false,
    runDisplay,
    displayResult: (result) => {
      if (result.kind === "failed") return { failureCode: result.failureCode };
      if (result.kind !== "success") return {};
      const submission = normalizeReviewSubmission(
        result.value as Parameters<typeof normalizeReviewSubmission>[0],
        submissionNormalization(invocation),
      );
      return {
        finalText: submission.summary,
        display: {
          target: invocation.snapshot.title,
          verdict: submission.verdict,
          findingCount: submission.findingCounts.total,
          blockingFindingCount: submission.findingCounts.blocking,
        },
      };
    },
    onSessionCreated: (created) => {
      session = created;
      return observeReviewerSession(created, invocation, observation);
    },
    onProgress: invocation.onProgress,
  });
  const recoveryProvenanceOmitted = outcome.kind === "canceled" || outcome.kind === "timeout";
  const submissionRecovery = recoveryProvenanceOmitted ? undefined : recovery.result();
  if (recoveryObservation) recoveryObservation.recovery = recovery.pilotObservation();
  const missingEvidenceFailure =
    outcome.kind === "failed" &&
    outcome.failureCode === "missing-structured-output" &&
    recoveryTerminal.missingEvidenceRejected === true;
  const result: ReviewerRunResult = {
    ...withEvidenceFailureReason(outcome, missingEvidenceFailure),
    modelId: recovery.inspector?.modelId ?? invocation.model.canonicalId,
    requestedThinkingLevel,
    effectiveThinkingLevel: recovery.inspector?.thinkingLevel ?? effectiveThinkingLevel,
    ...observedResultFields(observation),
    ...(submissionRecovery ? { submissionRecovery } : {}),
  };
  if (!invocation.audit || !session || !observation.trace) return result;
  return withReviewerAudit({ invocation, observation, session, protocolPrompt, result });
}
