import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const MAX_DIAGNOSTICS = 10;

/**
 * Pi resolves structured Bash results even on nonzero exits. Report only status metadata
 * to the parent: the script may have deliberately filtered commands, output and errors.
 * Remove when Pi provides equivalent diagnostics (earendil-works/pi#13077).
 */
export function registerCodemodeBashDiagnostics(pi: ExtensionAPI): void {
  const scripts = new Map<string, Map<number, string>>();

  pi.on("tool_execution_start", ({ toolName, toolCallId }) => {
    if (toolName === "codemode") scripts.set(toolCallId, new Map());
  });

  pi.on("tool_execution_end", (event) => {
    // Also clean up aborted scripts that never reach tool_result.
    scripts.delete(event.toolCallId);
    if (event.toolName !== "bash" || !event.parentToolCallId) return;
    const calls = scripts.get(event.parentToolCallId);
    if (!calls) return;

    // Pi assigns <parent id>/<n> in invocation order, not completion order.
    const index = Number(event.toolCallId.slice(event.parentToolCallId.length + 1));
    if (!Number.isSafeInteger(index) || index < 1) return;
    const data = event.result?.structuredContent;
    if (Number.isSafeInteger(data?.exit_code) && data.exit_code !== 0) {
      calls.set(index, `exit code ${data.exit_code}`);
    } else if (event.isError && data === undefined) {
      calls.set(index, "rejected");
    }
  });

  pi.on("tool_result", (event) => {
    if (event.toolName !== "codemode" || event.isError) return;
    const calls = scripts.get(event.toolCallId);
    if (!calls?.size) return;

    const lines = [...calls]
      .sort(([a], [b]) => a - b)
      .slice(0, MAX_DIAGNOSTICS)
      .map(([index, status]) => `- Call #${index}: ${status}`);
    if (calls.size > lines.length) lines.push(`… ${calls.size - lines.length} more`);
    const text = `\nBash diagnostics (numbered across all tool calls):\n${lines.join("\n")}`;
    if (event.content.some((block) => block.type === "text" && block.text === text)) return;
    return { content: [...event.content, { type: "text" as const, text }] };
  });
}
