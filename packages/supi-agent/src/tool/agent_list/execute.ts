import { relative } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Value } from "typebox/value";
import type { DelegationController } from "../../delegation/controller.ts";
import type { DelegationConversationCandidate } from "../../delegation/conversation-state.ts";
import { realpathOrResolve } from "../../path.ts";
import { agentProfileCatalogueStore } from "../../session.ts";
import {
  currentProfileReadOnly,
  currentProfileUnavailableReason,
} from "../agent_run/batch-preflight.ts";
import { agentListParameters } from "./input.ts";
import { type AgentListRow, buildAgentListResult } from "./result.ts";

type Execute = NonNullable<Parameters<ExtensionAPI["registerTool"]>[0]["execute"]>;

/** Build the public agent_list operation from raw branch history and live session state. */
export function makeAgentListExecute(controller: DelegationController): Execute {
  // biome-ignore lint/complexity/useMaxParams: Pi execute requires five parameters.
  return async (_callId, input, _signal, _onUpdate, ctx) => {
    if (!Value.Check(agentListParameters, input)) throw new Error("Invalid agent_list input.");
    const params = input as { offset?: number; limit?: number };
    const catalogue = agentProfileCatalogueStore.get();
    if (!catalogue)
      throw new Error("Agent Profile catalogue is not yet loaded. Wait for session start.");
    const offset = params.offset ?? 0;
    const limit = params.limit ?? 20;
    const rows = controller
      .conversations(ctx)
      .map((conversation) => buildAgentListRow(conversation, catalogue, ctx));
    return buildAgentListResult({ rows, offset, limit });
  };
}

function buildAgentListRow(
  conversation: DelegationConversationCandidate,
  catalogue: NonNullable<ReturnType<typeof agentProfileCatalogueStore.get>>,
  ctx: ExtensionContext,
): AgentListRow {
  const unavailableReason = conversationUnavailableReason(conversation, catalogue, ctx);
  const status = unavailableReason ? "unavailable" : (conversation.activity ?? "available");
  return {
    conversationId: conversation.conversationId,
    label: conversation.label ?? "(unavailable)",
    profileId: conversation.profileId ?? "(unavailable)",
    ...workspaceLabel(conversation, catalogue, ctx.cwd),
    status,
    ...(unavailableReason ? { reason: unavailableReason } : {}),
    ...(conversation.activity ? { activity: conversation.activity } : {}),
  };
}

function conversationUnavailableReason(
  conversation: DelegationConversationCandidate,
  catalogue: NonNullable<ReturnType<typeof agentProfileCatalogueStore.get>>,
  ctx: ExtensionContext,
): string | undefined {
  if (conversation.unavailableReason) return conversation.unavailableReason;
  if (!conversation.profileId && !conversation.activity)
    return "Saved profile information is missing.";
  if (conversation.profileId) {
    const profileReason = currentProfileUnavailableReason(conversation.profileId, catalogue, ctx);
    if (profileReason) return profileReason;
  }
  if (!conversation.activity && !conversation.hasSavedContext) {
    return "No valid saved checkpoint is available.";
  }
  return undefined;
}

/**
 * Name a writer's Shared Worktree, or any conversation's own cwd; read-only runs share freely.
 * The cwd is shown relative to the session's cwd when that is shorter, such as `../repo-wt2`.
 */
function workspaceLabel(
  conversation: DelegationConversationCandidate,
  catalogue: NonNullable<ReturnType<typeof agentProfileCatalogueStore.get>>,
  sessionCwd: string,
): { workspace?: string } {
  if (conversation.sharedWorktree) {
    const readOnly = conversation.profileId
      ? currentProfileReadOnly(conversation.profileId, catalogue)
      : undefined;
    return readOnly ? {} : { workspace: "shared worktree" };
  }
  return conversation.cwd ? { workspace: `cwd ${shortPath(conversation.cwd, sessionCwd)}` } : {};
}

function shortPath(path: string, sessionCwd: string): string {
  // Compare canonical paths: a saved cwd keeps the spelling the caller used.
  const relativePath = relative(realpathOrResolve(sessionCwd), realpathOrResolve(path)) || ".";
  return relativePath.length < path.length ? relativePath : path;
}
