// Pi extension that registers Pi's codemode tool with parts of its declaration removed, to find
// which part changes how a model uses the other tools. Load it instead of `builtin:codemode`.
// TOOL_FALLBACK_BENCH_CODEMODE selects the parts, comma-separated:
// - no-suffix: the other tools keep their own descriptions, without the line
//   "Codemode: `tools.<name>(args)` resolves to …" that codemode appends in mode "on".
// - short: codemode's own description is one sentence.

import { createCodemodeExtension, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SHORT_DESCRIPTION = "Run JavaScript that calls other tools: `await tools.<name>(args)`.";

export default function codemodeAblation(pi: ExtensionAPI) {
  const parts = new Set(
    (process.env.TOOL_FALLBACK_BENCH_CODEMODE ?? "").split(",").filter(Boolean),
  );
  return createCodemodeExtension()({
    ...pi,
    registerTool(tool) {
      if (tool.name !== "codemode") {
        pi.registerTool(tool);
        return;
      }
      pi.registerTool({
        ...tool,
        description: parts.has("short") ? SHORT_DESCRIPTION : tool.description,
        prepareLoadout(loadout) {
          const changes = tool.prepareLoadout?.(loadout);
          const descriptions = { ...changes?.descriptions };
          if (parts.has("no-suffix")) {
            for (const name of Object.keys(descriptions)) {
              if (name !== "codemode") delete descriptions[name];
            }
          }
          if (parts.has("short")) descriptions.codemode = SHORT_DESCRIPTION;
          return { ...changes, descriptions };
        },
      });
    },
  });
}
