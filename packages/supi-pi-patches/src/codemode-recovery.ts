import type { CodemodeToolDetails, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { failedScriptSpec } from "./tool/failed_script/spec.ts";

/** Refer to existing session data instead of persisting or repeating the source. */
export function sourceHint(id: string) {
  return `(await tools.${failedScriptSpec.name}({toolCallId:${JSON.stringify(id)}})).code`;
}

/** Keep rejected nested calls distinct from failed scripts. */
export function registerRecoveryHints(pi: ExtensionAPI) {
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
        call.status === "error" || call.status === "cancelled"
          ? [`#${index + 1} ${call.name}${call.error?.startsWith("ENOENT:") ? " (ENOENT)" : ""}`]
          : [],
      );
      if (!failed.length) return;
      const text = `\nFailed calls (script order): ${failed.slice(0, 10).join(", ")}. Pi hides nested Errors. For each rejection emit {name:reason.name,message:reason.message}. Do not replay writes.`;
      return { content: [...event.content, { type: "text" as const, text }] };
    }
    const text = `\nStore changes were discarded. Completed tool calls were not rolled back. Inspect ${sourceHint(event.toolCallId)}; resume without repeating completed writes.`;
    return { content: [...event.content, { type: "text" as const, text }] };
  });
}
