import type { CodemodeToolDetails, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { declareToolOwner } from "@mrclrchtr/supi-core/context";
import { failedScriptSpec } from "./failed_script/spec.ts";
import { readPageSpec } from "./read_page/spec.ts";

/** Register script helpers once per extension API. */
export function registerRecoveryTools(pi: ExtensionAPI) {
  declareToolOwner(readPageSpec.name, "supi-pi-patches");
  pi.registerTool(readPageSpec);
  declareToolOwner(failedScriptSpec.name, "supi-pi-patches");
  pi.registerTool(failedScriptSpec);
  pi.on("tool_result", (event) => {
    if (event.toolName !== "codemode") return;
    if (!event.isError) {
      if (
        !event.content.some(
          (block) =>
            block.type === "text" && block.text.includes('"status":"rejected","reason":{}'),
        )
      )
        return;
      // Never paste raw errors into output: the script may deliberately filter private paths.
      const calls = (event.details as CodemodeToolDetails | undefined)?.calls;
      if (!Array.isArray(calls)) return;
      const failed = calls.flatMap((call, index) =>
        call.status === "error"
          ? [`#${index + 1} ${call.name}${call.error?.startsWith("ENOENT:") ? " (ENOENT)" : ""}`]
          : [],
      );
      if (!failed.length) return;
      const text = `\nFailed calls: ${failed.slice(0, 10).join(", ")}. Pi hides nested Errors. For each rejection emit {name:reason.name,message:reason.message}. Do not replay writes.`;
      return { content: [...event.content, { type: "text" as const, text }] };
    }
    const text = `\nInspect (await tools.failed_script({toolCallId:${JSON.stringify(event.toolCallId)}})).code; resume without repeating completed writes.`;
    return { content: [...event.content, { type: "text" as const, text }] };
  });
}
