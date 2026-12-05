import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  type AgentRunOutcome,
  type AgentSessionInputs,
  captureAgentRunAuxiliaryModels,
  createAgentRunProviderAuthority,
  createDebugAgentRunRetrospective,
  createEarlyCancellationDiagnostics,
  getAgentRunRegistry,
  openAgentsViewer,
  raceAgentRunStartup,
  startRegisteredAgentRun,
  withCancellableLoader,
} from "@mrclrchtr/supi-agent-runtime/api";
import { supiProjectTrust } from "@mrclrchtr/supi-core/config";
import { requestChildWebTools } from "@mrclrchtr/supi-core/session";
import { makeReadinessCheck } from "../capabilities.ts";
import { buildModelContext, resolveAgentProfile } from "../model-policy.ts";
import { resolveAgentDirectory } from "../resources.ts";
import type { ResolvedAgentProfile } from "../types.ts";
import { createPlanCriticAskUserTool } from "./ask-user-tool.ts";
import {
  type ContinuedPlanCritic,
  createPlanCriticCheckpoint,
  PLAN_CRITIC_CHECKPOINT_TYPE,
  readSavedPlanCritic,
} from "./checkpoint.ts";
import { readConversation } from "./conversation.ts";
import { readLastAnswer } from "./last-answer.ts";
import { PLAN_CRITIC_PROFILE_ID, planCriticPolicy } from "./profile.ts";
import { buildPlanCriticPrompt, buildRevisedPlanPrompt, framePlanCritique } from "./prompt.ts";
import { loadPlanCritiqueSettings } from "./settings.ts";
import { resolvePlanCriticSkills } from "./skills.ts";

/** Slash command name, without the leading slash. */
export const PLAN_CRITIQUE_COMMAND = "supi-plan-critique";

/** Argument that starts a new Plan Critic instead of continuing the saved one. */
const FRESH_ARGUMENT = "fresh";
const WORKING_SOURCE = "supi-agent";
const EXCERPT_CHARS = 60;

/** Register `/supi-plan-critique`. `homeDir` overrides the home of the global settings in tests. */
export function registerPlanCritiqueCommand(pi: ExtensionAPI, homeDir?: string): void {
  pi.registerCommand(PLAN_CRITIQUE_COMMAND, {
    description:
      "Let a Plan Critic check the last answer and hand its critique back (fresh: start a new Plan Critic)",
    getArgumentCompletions: (prefix) =>
      FRESH_ARGUMENT.startsWith(prefix.trim())
        ? [
            {
              value: FRESH_ARGUMENT,
              label: FRESH_ARGUMENT,
              description: "Start a new Plan Critic instead of continuing the earlier one",
            },
          ]
        : null,
    handler: (args, ctx) => runPlanCritique(pi, ctx, args, homeDir),
  });
}

async function runPlanCritique(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  args: string,
  homeDir?: string,
): Promise<void> {
  const argument = args.trim();
  if (argument !== "" && argument !== FRESH_ARGUMENT) {
    if (ctx.hasUI) {
      ctx.ui.notify(
        `Unknown argument "${argument}". Use /${PLAN_CRITIQUE_COMMAND} or /${PLAN_CRITIQUE_COMMAND} ${FRESH_ARGUMENT}.`,
        "warning",
      );
    }
    return;
  }
  if (ctx.mode !== "tui") {
    if (ctx.hasUI) ctx.ui.notify("Plan Critique runs only in the interactive TUI.", "warning");
    return;
  }
  if (!ctx.isIdle()) {
    ctx.ui.notify("Wait until the agent has finished before starting a Plan Critique.", "warning");
    return;
  }
  // Compaction-aware, like the Plan Author's own context; checkpoints are read from the raw branch.
  const entries = ctx.sessionManager.buildContextEntries();
  const answer = readLastAnswer(entries);
  if (answer.kind === "refused") {
    ctx.ui.notify(answer.message, "warning");
    return;
  }
  const continued = selectPlanCritic(
    ctx,
    ctx.sessionManager.getBranch(),
    argument === FRESH_ARGUMENT,
  );
  const conversation = readConversation(entries, answer.entryIndex, continued);
  const criticInput = {
    plan: answer.text,
    ...(answer.openQuestions ? { openQuestions: answer.openQuestions } : {}),
    ...(conversation ? { conversation } : {}),
  };

  // Dismissing a form of the Plan Critic stops the whole Plan Critique.
  const dismissal = new AbortController();
  const askUser = createPlanCriticAskUserTool({
    pi,
    ctx,
    onDismiss: () => dismissal.abort(),
  });
  const resolved = resolvePlanCritic(pi, ctx, askUser, homeDir);
  if ("refusal" in resolved) {
    ctx.ui.notify(resolved.refusal, "error");
    return;
  }

  const registry = getAgentRunRegistry(pi);
  const runKey = randomUUID();
  const batchId = randomUUID();
  pi.events.emit("supi:working:start", { source: WORKING_SOURCE });
  try {
    const outcome = await withCancellableLoader(
      ctx,
      continued ? "Plan Critic is checking the revised plan…" : "Plan Critic is checking the plan…",
      async (signal): Promise<AgentRunOutcome<string | undefined>> => {
        const authorized = await authorizeAuxiliaryModels(resolved.inputs, signal);
        if (!authorized) {
          return { kind: "canceled", diagnostics: createEarlyCancellationDiagnostics() };
        }
        const inputs = continued ? { ...authorized, context: continued.context } : authorized;
        const handle = startRegisteredAgentRun<string>({
          inputs,
          prompt: continued
            ? buildRevisedPlanPrompt(criticInput)
            : buildPlanCriticPrompt(criticInput),
          captureContext: true,
          signal: AbortSignal.any([signal, dismissal.signal]),
          readinessCheck: makeReadinessCheck(resolved.inputs.tools),
          completionResolver: (session) => session.getLastAssistantText(),
          retrospective: createDebugAgentRunRetrospective({
            source: WORKING_SOURCE,
            runKey,
            batchId,
            taskId: PLAN_CRITIC_PROFILE_ID,
            label: "plan critique",
            cwd: ctx.cwd,
          }),
          registry,
          registration: {
            metadata: {
              runKey,
              batchId,
              taskId: "Plan Critique",
              kind: "Plan Critic",
              label: planExcerpt(answer.text),
              cwd: resolved.inputs.cwd,
              modelId: `${resolved.model.provider}/${resolved.model.id}`,
              thinkingLevel: resolved.thinkingLevel,
              tools: resolved.inputs.tools ?? [],
              taskDescription: continued
                ? "Check of the revised plan by the earlier Plan Critic."
                : "Independent check of the last agent answer.",
              startedAt: Date.now(),
            },
          },
          transcriptSystemPrompt: resolved.profile.customSystemPrompt,
        });
        try {
          const result = await handle.taskResult;
          registry.setDisplayResult(handle.runKey, displayResult(result));
          return result;
        } catch (error) {
          registry.setDisplayResult(handle.runKey, { failureCode: "unexpected-runner-failure" });
          throw error;
        }
      },
      {
        openAgents: () => openAgentsViewer(pi, ctx),
        transcript: { registry, runKey },
        failureMessage: "Plan Critique failed unexpectedly.",
      },
    );
    // A rejected run was already reported by the loader.
    if (outcome)
      deliverCritique(pi, ctx, outcome, { dismissed: dismissal.signal.aborted, continued });
  } finally {
    pi.events.emit("supi:working:end", { source: WORKING_SOURCE });
  }
}

/**
 * Select the saved Plan Critic this Plan Critique continues: the latest one on the active branch,
 * unless the user asked for a fresh one. An unusable saved conversation starts a new Plan Critic
 * with a notice instead of blocking the command.
 */
function selectPlanCritic(
  ctx: ExtensionCommandContext,
  branch: ReturnType<ExtensionCommandContext["sessionManager"]["getBranch"]>,
  fresh: boolean,
): ContinuedPlanCritic | undefined {
  if (fresh) return undefined;
  const saved = readSavedPlanCritic(branch);
  if (saved.kind === "invalid") {
    ctx.ui.notify(
      "The saved conversation of the earlier Plan Critic is unusable, so a new Plan Critic starts.",
      "warning",
    );
    return undefined;
  }
  return saved.kind === "saved" ? saved : undefined;
}

/**
 * Resolve the Plan Critic's policy for one Plan Critique from its settings and the containing
 * session, or explain why none can start.
 */
function resolvePlanCritic(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  askUser: ReturnType<typeof createPlanCriticAskUserTool>,
  homeDir?: string,
): ResolvedAgentProfile | { readonly refusal: string } {
  const settings = loadPlanCritiqueSettings(ctx.cwd, supiProjectTrust(ctx, { homeDir }), homeDir);
  if ("invalid" in settings) return { refusal: `Plan Critique cannot start: ${settings.invalid}` };
  const skills = resolvePlanCriticSkills(
    settings.skills,
    settings.skills.length > 0 ? (ctx.getSystemPromptOptions().skills ?? []) : [],
  );
  if ("refusal" in skills) return { refusal: `Plan Critique cannot start: ${skills.refusal}` };
  // One capture per Plan Critique; absent when the session provides no Web tools (ADR 0026).
  const webTools = requestChildWebTools(pi.events, { configCwd: ctx.cwd });
  const resolved = resolveAgentProfile(planCriticPolicy(settings), buildModelContext(ctx), {
    cwd: ctx.cwd,
    agentDir: resolveAgentDirectory(),
    projectTrusted: ctx.isProjectTrusted(),
    providerAuthority: createAgentRunProviderAuthority(ctx.modelRegistry),
    customTools: [askUser],
    ...(skills.paths.length > 0 ? { skillPaths: skills.paths } : {}),
    ...(webTools ? { webTools } : {}),
  });
  if ("code" in resolved) {
    // Policy diagnostics name no model; add the reference the user configured.
    const subject = settings.model ? ` with ${settings.model}` : "";
    return { refusal: `Plan Critique cannot start${subject}: ${resolved.message}` };
  }
  return resolved;
}

/**
 * With codemode, authorize the classifiers and image models the session has right now for the
 * run's scripts: one snapshot per Plan Critique. Resolves to `undefined` when the user cancels
 * first; Pi cannot cancel the lookup, so a stalled provider must not block Escape.
 */
async function authorizeAuxiliaryModels(
  inputs: AgentSessionInputs,
  signal: AbortSignal,
): Promise<AgentSessionInputs | undefined> {
  if (!inputs.tools?.includes("codemode")) return inputs;
  const lookup = captureAgentRunAuxiliaryModels(inputs.providerAuthority);
  try {
    const authorizedAuxiliaryModels = await raceAgentRunStartup(lookup, signal).result;
    return { ...inputs, authorizedAuxiliaryModels };
  } catch (error) {
    if (signal.aborted) return undefined;
    throw error;
  }
}

/**
 * Send the framed critique, or report why nothing was sent. Only a sent critique saves its Plan
 * Critic for the next Plan Critique, as a checkpoint directly before the message.
 */
function deliverCritique(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  outcome: AgentRunOutcome<string | undefined>,
  run: { readonly dismissed: boolean; readonly continued: ContinuedPlanCritic | undefined },
): void {
  // A dismissed form ends the run as canceled; the child may still close an aborted turn.
  if (run.dismissed) {
    ctx.ui.notify("You dismissed the Plan Critic's questions. Nothing was sent.", "info");
    return;
  }
  if (outcome.kind !== "success") {
    ctx.ui.notify(failureNotice(outcome), outcome.kind === "canceled" ? "info" : "error");
    return;
  }
  const critique = outcome.value?.trim();
  if (!critique) {
    ctx.ui.notify("The Plan Critic ended without a closing message. Nothing was sent.", "error");
    return;
  }
  const message = framePlanCritique(critique);
  // pi.sendUserMessage() reports a busy session only through Pi's extension error channel.
  if (!ctx.isIdle()) {
    // Keep a draft the user typed while the run was active.
    const draft = ctx.ui.getEditorText();
    ctx.ui.setEditorText(draft.trim() ? `${draft}\n\n${message}` : message);
    ctx.ui.notify(
      draft.trim()
        ? "The agent became busy, so the critique was not sent. It was added after your draft in the editor; submit it when the agent is idle."
        : "The agent became busy, so the critique was not sent. It is in the editor; submit it when the agent is idle.",
      "warning",
    );
    return;
  }
  const checkpoint = createPlanCriticCheckpoint(outcome.context, run.continued);
  if (checkpoint) pi.appendEntry(PLAN_CRITIC_CHECKPOINT_TYPE, checkpoint);
  pi.sendUserMessage(message);
}

function failureNotice(outcome: Exclude<AgentRunOutcome<unknown>, { kind: "success" }>): string {
  if (outcome.kind === "canceled") return "Plan Critique canceled. Nothing was sent.";
  if (outcome.kind === "timeout") return "Plan Critique timed out. Nothing was sent.";
  return `Plan Critique failed (${outcome.failureCode}). Nothing was sent.`;
}

function displayResult(outcome: AgentRunOutcome<string | undefined>) {
  if (outcome.kind === "success") return outcome.value ? { finalText: outcome.value } : {};
  if (outcome.kind === "failed") return { failureCode: outcome.failureCode };
  return { failureCode: outcome.kind };
}

/**
 * Short human-only label for `/agents`: the plan's first non-empty line without Markdown
 * markers, capped. Debug data keeps fixed identifiers and never receives plan text.
 */
export function planExcerpt(plan: string): string {
  const line =
    plan
      .split("\n")
      .map((candidate) =>
        candidate
          .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)*/, "")
          .replaceAll("**", "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .find((candidate) => candidate.length > 0) ?? "";
  return line.length > EXCERPT_CHARS ? `${line.slice(0, EXCERPT_CHARS - 1).trimEnd()}…` : line;
}
