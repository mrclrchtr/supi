// biome-ignore lint/style/noExcessiveLinesPerFile: the sequential interactive Review flow stays auditable in one module.
import { buildSessionContext, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  type AgentRunRegistry,
  createAgentRunProviderAuthority,
  openAgentsViewer,
  withCancellableLoader,
} from "@mrclrchtr/supi-agent-runtime/api";
import type { LocalReviewAuditStore } from "../audit/local-review-audit-store.ts";
import { resolveReviewConfig } from "../config.ts";
import { collectPlannerContext } from "../history/collect.ts";
import type { ReviewIndicator } from "../indicator/review-indicator.ts";
import {
  CURRENT_SESSION_REVIEW_MODEL,
  getSelectableReviewModels,
  resolveAgentReviewModel,
  resolveRecoveryReviewModel,
} from "../model.ts";
import type { ReviewArtifactStore } from "../session/review-artifact-store.ts";
import { type ReviewThinkingLevel, resolveReviewThinkingLevel } from "../thinking.ts";
import { createReviewOutput } from "../tool/output-page.ts";
import { formatReviewBatch } from "../tool/review_run/format.ts";
import { queuePostReviewTurn } from "../tool/review_run/post-policy.ts";
import { captureReviewTarget, draftReviewTasks, runReview } from "../tool/review_run/workflow.ts";
import type {
  PlanningRecord,
  ReviewInput,
  ReviewMode,
  ReviewModelSelection,
  ReviewScope,
  ReviewSnapshot,
  ReviewTargetSpec,
  ReviewTask,
} from "../types.ts";
import { captureReviewerWebTools } from "../web-access.ts";
import {
  formatInteractiveReviewScope,
  selectInteractiveReviewScope,
} from "./review-scope-picker.ts";
import { type InteractiveTarget, selectInteractiveTarget } from "./review-target-picker.ts";

type CommandContext = Parameters<Parameters<ExtensionAPI["registerCommand"]>[1]["handler"]>[1];

type EditableReview = Omit<ReviewInput, "tasks"> & {
  tasks: Array<Omit<ReviewTask, "mode"> & { mode?: ReviewMode }>;
};

const REVIEW_FAILURE_MESSAGE = "Review failed unexpectedly.";

function manualReview(): EditableReview {
  return {
    tasks: [
      {
        id: "general",
        instructions: "Review the selected target against the requested criteria.",
      },
    ],
  };
}

function hasChangeTask(review: ReviewInput): boolean {
  return review.tasks.some((task) => task.mode === "change");
}

function selectReviewerModel(ctx: CommandContext): Promise<ReviewModelSelection | undefined> {
  const models = getSelectableReviewModels(ctx);
  if (models.length === 0) {
    ctx.ui.notify("No scoped reviewer models are available.", "error");
    return Promise.resolve(undefined);
  }
  return ctx.ui
    .select(
      "Reviewer model",
      models.map((model) => model.canonicalId),
    )
    .then((id) => models.find((model) => model.canonicalId === id));
}

/** Edit one task's instructions. Undefined stops the interactive Review. */
async function editTaskInstructions(
  ctx: CommandContext,
  opts: { index: number; taskCount: number; id: string; defaultInstructions: string },
): Promise<string | undefined> {
  const { index, taskCount, id, defaultInstructions } = opts;
  const label = taskCount > 1 ? `Task ${index + 1} of ${taskCount}: ${id}` : `Task: ${id}`;
  const instructions = await ctx.ui.editor(label, defaultInstructions);
  if (instructions === undefined) return undefined;
  if (!instructions.trim()) {
    ctx.ui.notify("Task instructions must not be blank.", "error");
    return undefined;
  }
  return instructions.trim();
}

/** Ask for Review Mode after each task edit and retain the drafted mode as the visible first choice. */
async function selectTaskMode(
  ctx: CommandContext,
  task: { id: string; mode?: ReviewMode },
  modes: ReviewMode[],
): Promise<ReviewMode | undefined> {
  const choices =
    task.mode && modes.includes(task.mode)
      ? [task.mode, ...modes.filter((mode) => mode !== task.mode)]
      : modes;
  const title = task.mode
    ? `Review Mode for ${task.id} (current: ${task.mode})`
    : `Review Mode for ${task.id}`;
  const mode = await ctx.ui.select(title, choices);
  return mode === "change" || mode === "state"
    ? choices.includes(mode)
      ? mode
      : undefined
    : undefined;
}

/** Edit each task in sequence. Mode is selected explicitly after its instructions. */
async function editReviewInteractive(
  ctx: CommandContext,
  review: EditableReview,
  options: { allowResize: boolean; modes: ReviewMode[] },
): Promise<ReviewInput | undefined> {
  let taskCount = review.tasks.length;
  if (options.allowResize) {
    const count = await ctx.ui.select("How many review tasks?", ["1", "2", "3", "4"]);
    if (!count) return undefined;
    taskCount = Number(count);
  }

  const tasks: ReviewTask[] = [];
  for (let index = 0; index < taskCount; index++) {
    const existing = review.tasks[index];
    const id = existing?.id ?? `task-${index + 1}`;
    const instructions = await editTaskInstructions(ctx, {
      index,
      taskCount,
      id,
      defaultInstructions: existing?.instructions ?? "",
    });
    if (instructions === undefined) return undefined;
    const mode = await selectTaskMode(ctx, { id, mode: existing?.mode }, options.modes);
    if (!mode) return undefined;
    tasks.push({ id, instructions, mode });
  }

  const sharedContext = await ctx.ui.editor(
    "Shared context (optional)",
    review.sharedContext ?? "",
  );
  if (sharedContext === undefined) return undefined;
  return { ...(sharedContext.trim() ? { sharedContext: sharedContext.trim() } : {}), tasks };
}

async function captureInteractiveTarget(
  ctx: CommandContext,
  target: ReviewTargetSpec,
): Promise<ReviewSnapshot | undefined> {
  const outcome = await withCancellableLoader(
    ctx,
    "Resolving target…",
    (signal) => captureReviewTarget(ctx.cwd, target, signal),
    { finishOnAbort: true, failureMessage: REVIEW_FAILURE_MESSAGE },
  );
  if (!outcome) return undefined;
  if (outcome.kind === "captured") return outcome.snapshot;
  ctx.ui.notify(outcome.reason, "error");
  return undefined;
}

interface InteractivePlannerDraft {
  review: ReviewInput;
  snapshot: ReviewSnapshot;
  planning: PlanningRecord;
}

async function draftInteractiveReview(
  ctx: CommandContext,
  target: ReviewTargetSpec,
  scope: ReviewScope,
  plannerThinkingLevel?: ReviewThinkingLevel,
): Promise<InteractivePlannerDraft | undefined> {
  const { config } = resolveReviewConfig(ctx);
  const plannerModel = resolveAgentReviewModel(ctx, config.plannerModel);
  const session = buildSessionContext(
    ctx.sessionManager.getEntries(),
    ctx.sessionManager.getLeafId(),
  );
  const outcome = await withCancellableLoader(
    ctx,
    "Planning review…",
    (signal) =>
      draftReviewTasks({
        cwd: ctx.cwd,
        providerAuthority: createAgentRunProviderAuthority(ctx.modelRegistry),
        target,
        scope,
        plannerContext: collectPlannerContext(session.messages),
        plannerModel,
        plannerThinkingLevel,
        reviewerCodemodeEnabled: config.reviewerCodemodeEnabled,
        ...(config.reviewerWebEnabled ? { reviewerWebEnabled: true } : {}),
        signal,
      }),
    { failureMessage: REVIEW_FAILURE_MESSAGE },
  );
  if (!outcome) return undefined;
  if (outcome.kind === "planned") {
    return {
      review: outcome.planning.draft,
      snapshot: outcome.snapshot,
      planning: outcome.planning,
    };
  }
  if (outcome.kind === "no-target") {
    ctx.ui.notify(outcome.reason, "error");
    return undefined;
  }
  ctx.ui.notify(
    outcome.result.kind === "canceled"
      ? "Review planning canceled."
      : "Planner did not produce a valid draft.",
    outcome.result.kind === "canceled" ? "info" : "error",
  );
  return undefined;
}

async function executeInteractiveReview(
  ctx: CommandContext,
  input: {
    pi: ExtensionAPI;
    target: ReviewTargetSpec;
    review: ReviewInput;
    scope: ReviewScope;
    reviewerModel: ReviewModelSelection;
    reviewerThinkingLevel: ReviewThinkingLevel;
    expectedSnapshot: ReviewSnapshot;
    expectedSnapshotTarget: ReviewTargetSpec;
    planning?: PlanningRecord;
    provenance: "caller-supplied" | "planner-assisted";
    auditStore?: LocalReviewAuditStore;
    registry?: AgentRunRegistry;
    indicator?: ReviewIndicator;
  },
) {
  const { config } = resolveReviewConfig(ctx);
  const auditStore = config.auditEnabled ? input.auditStore : undefined;
  const recoveryModel = resolveRecoveryReviewModel(ctx, config.recoveryModel);
  const reviewerWebTools = captureReviewerWebTools(
    config.reviewerWebEnabled,
    input.pi.events,
    ctx.cwd,
  );
  const run = input.indicator?.startForeground(ctx, input.review.tasks.length);
  try {
    return await withCancellableLoader(
      ctx,
      `Reviewing… (${formatInteractiveReviewScope(input.scope)})`,
      (signal) =>
        runReview({
          cwd: ctx.cwd,
          providerAuthority: createAgentRunProviderAuthority(ctx.modelRegistry),
          target: input.target,
          review: input.review,
          scope: input.scope,
          reviewerModel: input.reviewerModel,
          reviewerThinkingLevel: input.reviewerThinkingLevel,
          reviewerCodemodeEnabled: config.reviewerCodemodeEnabled,
          ...(reviewerWebTools ? { reviewerWebTools } : {}),
          ...(recoveryModel ? { recoveryModel } : {}),
          ...(config.recoveryModel !== "disabled" &&
          config.recoveryModel !== CURRENT_SESSION_REVIEW_MODEL &&
          !recoveryModel
            ? { recoveryModelId: config.recoveryModel }
            : {}),
          expectedSnapshot: input.expectedSnapshot,
          expectedSnapshotTarget: input.expectedSnapshotTarget,
          ...(input.planning ? { planning: input.planning } : {}),
          provenance: input.provenance,
          bootstrapCommand: config.bootstrapCommand,
          projectTrusted: ctx.isProjectTrusted(),
          ...(auditStore ? { auditStore } : {}),
          ...(input.registry ? { registry: input.registry } : {}),
          signal,
          onUpdate: (update) => run?.update(update.details),
        }),
      { openAgents: () => openAgentsViewer(input.pi, ctx), failureMessage: REVIEW_FAILURE_MESSAGE },
    );
  } finally {
    run?.end();
  }
}

interface ReviewCommandServices {
  pi: ExtensionAPI;
  artifactStore: ReviewArtifactStore;
  auditStore: LocalReviewAuditStore;
  registry?: AgentRunRegistry;
  /** Footer Review Indicator of the session. */
  indicator?: ReviewIndicator;
}

/** Select the target after Review Modes are edited. State batches never pass a before endpoint. */
function finalTarget(
  selected: InteractiveTarget,
  review: ReviewInput,
): ReviewTargetSpec | undefined {
  if (!hasChangeTask(review)) return selected.stateTarget;
  return selected.changeTarget;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: every cancellation stops before reviewer execution.
export async function runReviewCommand(
  ctx: CommandContext,
  services: ReviewCommandServices,
): Promise<void> {
  const { pi, artifactStore, auditStore, registry, indicator } = services;
  if (!ctx.hasUI) return;
  let selectedTarget: InteractiveTarget | undefined;
  try {
    selectedTarget = await selectInteractiveTarget(ctx);
  } catch (error) {
    ctx.ui.notify(
      error instanceof Error ? error.message : "Could not select a Review Target.",
      "error",
    );
    return;
  }
  if (!selectedTarget) return;
  const reviewerModel = await selectReviewerModel(ctx);
  if (!reviewerModel) return;
  const scope = await selectInteractiveReviewScope(ctx);
  if (!scope) return;
  const planningChoice = await ctx.ui.select("Review planning", [
    "Write my own tasks",
    "AI suggests tasks",
  ]);
  if (!planningChoice) return;

  const { config } = resolveReviewConfig(ctx);
  let reviewerThinkingLevel: ReviewThinkingLevel;
  let plannerThinkingLevel: ReviewThinkingLevel | undefined;
  try {
    reviewerThinkingLevel = resolveReviewThinkingLevel(config.reviewerThinkingLevel, "Reviewer");
    plannerThinkingLevel =
      planningChoice === "AI suggests tasks"
        ? resolveReviewThinkingLevel(config.plannerThinkingLevel, "Planner")
        : undefined;
  } catch (error) {
    ctx.ui.notify(
      error instanceof Error ? error.message : "Invalid Review thinking level.",
      "error",
    );
    return;
  }

  const plannerDraft =
    planningChoice === "AI suggests tasks"
      ? await draftInteractiveReview(
          ctx,
          selectedTarget.selectedTarget,
          scope,
          plannerThinkingLevel,
        )
      : undefined;
  if (planningChoice === "AI suggests tasks" && !plannerDraft) return;
  const snapshot =
    plannerDraft?.snapshot ?? (await captureInteractiveTarget(ctx, selectedTarget.selectedTarget));
  if (!snapshot) return;
  const draftChoice = plannerDraft
    ? await ctx.ui.select("Planner Draft", [
        "Edit planner draft",
        "Discard draft and write my own tasks",
      ])
    : undefined;
  if (plannerDraft && !draftChoice) return;

  const usePlannerDraft = draftChoice === "Edit planner draft";
  const review = usePlannerDraft && plannerDraft ? plannerDraft.review : manualReview();
  const modes: ReviewMode[] =
    selectedTarget.changeTarget && snapshot.changes.length > 0 ? ["change", "state"] : ["state"];
  const edited = await editReviewInteractive(ctx, review, {
    allowResize: !usePlannerDraft,
    modes,
  });
  if (!edited) return;
  const target = finalTarget(selectedTarget, edited);
  if (!target) {
    ctx.ui.notify("Change Review Mode is unavailable for a root commit.", "error");
    return;
  }
  const approved = await ctx.ui.confirm(
    "Run review?",
    `${edited.tasks.length} task(s) using ${reviewerModel.canonicalId}\nFocus: ${formatInteractiveReviewScope(scope)}`,
  );
  if (!approved) return;
  const outcome = await executeInteractiveReview(ctx, {
    pi,
    target,
    review: edited,
    scope,
    reviewerModel,
    reviewerThinkingLevel,
    expectedSnapshot: snapshot,
    expectedSnapshotTarget: selectedTarget.selectedTarget,
    ...(usePlannerDraft && plannerDraft ? { planning: plannerDraft.planning } : {}),
    provenance: usePlannerDraft ? "planner-assisted" : "caller-supplied",
    auditStore,
    ...(registry ? { registry } : {}),
    ...(indicator ? { indicator } : {}),
  });
  if (!outcome) return;
  if (outcome.kind !== "completed") {
    ctx.ui.notify(outcome.reason, "error");
    return;
  }
  const output = createReviewOutput(artifactStore, formatReviewBatch(outcome.details));
  pi.sendMessage({
    customType: "supi-review",
    content: output.text,
    display: true,
    details: { ...outcome.details, output: output.reference, usage: outcome.usage },
  });
  indicator?.record(outcome.details);
  queuePostReviewTurn(
    pi,
    resolveReviewConfig(ctx).config.postReviewPolicy,
    outcome.details,
    output.reference,
  );
}
