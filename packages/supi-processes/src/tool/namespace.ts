import type { ToolNamespace } from "@earendil-works/pi-coding-agent";

/** Background shell tools available directly and in scripts. */
export const processNamespace: ToolNamespace = {
  name: "process",
  description: "Start background Bash commands and collect results.",
};
