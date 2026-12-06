import type { ToolNamespace } from "@earendil-works/pi-coding-agent";

/** Codemode namespace shared by the script-callable Review tools. */
export const REVIEW_TOOL_NAMESPACE: ToolNamespace = {
  name: "review",
  description: "Read reviewer replays produced by review_run.",
  instructions:
    "review_audit lists local reviewer replays; start with the Replay Outline before message or raw views.",
};
