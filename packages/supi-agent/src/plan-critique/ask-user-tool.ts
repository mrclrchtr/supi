import {
  defineTool,
  type ExtensionAPI,
  type ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import {
  AskUserParamsSchema,
  AskUserValidationError,
  type NormalizedQuestionnaire,
  normalizeQuestionnaire,
  openAskUserForm,
} from "@mrclrchtr/supi-ask-user/api";
import {
  formatTitle,
  isTerminalStatusExternal,
  signalWaiting,
} from "@mrclrchtr/supi-core/terminal";

const SOURCE = "supi-agent";

/** What the Plan Critic's `ask_user` tool borrows from the containing session. */
export interface PlanCriticAskUserOptions {
  /** Extension API of the containing session: event bus and session name. */
  readonly pi: Pick<ExtensionAPI, "events" | "getSessionName">;
  /** Context of the command handler; its UI opens the form, never the child's print-mode UI. */
  readonly ctx: Pick<ExtensionCommandContext, "ui" | "mode" | "cwd">;
  /** Called when the user dismisses the form; it must stop the Plan Critique. */
  readonly onDismiss: () => void;
}

/**
 * Build the Plan Critic's `ask_user` tool: the parent tool's name and parameter schema, backed
 * by the shared Ask User form in the containing session (ADR 0015).
 *
 * A submitted form returns the `AskUserOutcome` as JSON; unanswered questions arrive with
 * `answered: false` under `outcome: "needs_discussion"`. Dismissing the form calls `onDismiss`
 * and fails the call, so the run ends as canceled.
 */
export function createPlanCriticAskUserTool(options: PlanCriticAskUserOptions) {
  const { pi, ctx } = options;
  return defineTool({
    name: "ask_user",
    label: "Ask User",
    description:
      "Ask the user in a blocking form. Use it for the plan's open questions (with your recommendation), for changes with a real trade-off, and for claims you could not verify; not for plain factual corrections. Supports 1-10 choice/text questions per form, one form at a time. Unanswered questions return answered: false under outcome needs_discussion: the user left them undecided.",
    parameters: AskUserParamsSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    // Keep user forms out of nested tool calls such as codemode scripts.
    exposure: "model-only",
    executionMode: "sequential",
    // biome-ignore lint/complexity/useMaxParams: pi ToolDefinition.execute signature
    async execute(_toolCallId, params, signal, _onUpdate, _childCtx) {
      // The child's own context runs in print mode without UI; only the command's UI can ask.
      const questionnaire = normalize(params);
      const outcome = await openAskUserForm(questionnaire, {
        ui: ctx.ui,
        signal,
        pi,
        onToggleToolsExpanded: () => ctx.ui.setToolsExpanded(!ctx.ui.getToolsExpanded()),
        onAcquire: () => {
          // Herdr marks the pane blocked through the form's waiting signal.
          if (!isTerminalStatusExternal(ctx.mode)) {
            signalWaiting(ctx, "pi — waiting for your input");
          }
          // Closes the /agents viewer and pauses the tab spinner.
          pi.events.emit("supi:ask-user:start", { source: SOURCE });
        },
        onRelease: () => {
          pi.events.emit("supi:ask-user:end", { source: SOURCE });
          ctx.ui.setTitle(formatTitle(pi.getSessionName(), ctx.cwd));
        },
      });
      if ("kind" in outcome) {
        if (outcome.kind === "abort") throw new Error("The Plan Critique was canceled.");
        options.onDismiss();
        throw new Error("The user dismissed the form. The Plan Critique ends.");
      }
      return {
        content: [{ type: "text", text: JSON.stringify(outcome) }],
        details: outcome,
      };
    },
  });
}

function normalize(params: unknown): NormalizedQuestionnaire {
  try {
    return normalizeQuestionnaire(params as Parameters<typeof normalizeQuestionnaire>[0]);
  } catch (error) {
    // Report invalid forms as a plain tool error so the Plan Critic can correct its call.
    if (error instanceof AskUserValidationError) throw new Error(error.message, { cause: error });
    throw error;
  }
}
