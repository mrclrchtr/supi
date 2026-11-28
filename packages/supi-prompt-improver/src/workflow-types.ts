import type { Api, Model } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { PromptImproverContext } from "./context.ts";
import type { PromptImproverDiagnostics } from "./diagnostics.ts";
import type { CommandContext, DraftOwnership } from "./draft.ts";

export interface WorkflowState {
  /** Event bus of the extension; announces screens that wait for the user. */
  pi: Pick<ExtensionAPI, "events">;
  ctx: CommandContext;
  model: Model<Api>;
  modelId: string;
  draft: string;
  background: PromptImproverContext;
  ownership: DraftOwnership;
  controller: AbortController;
  diagnostics: PromptImproverDiagnostics;
}

export interface PreparedProposal {
  proposal: string;
  context: PromptImproverContext;
}

export interface RunResult {
  outcome: "accepted" | "dismissed" | "unchanged" | "cancelled" | "stale" | "failed" | "rejected";
  reasonCode: string;
}
