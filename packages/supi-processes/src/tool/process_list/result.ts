import type { Processes } from "../../session.ts";
import type { ProcessDetails } from "../render.ts";

/** Project the same bounded summaries to the model and Codemode. */
export function listResult(processes: ReturnType<Processes["list"]>) {
  const lines = processes.map(({ processId, status, exit_code, elapsedMs, label }) => {
    const code = exit_code === undefined ? "" : ` exit_code=${exit_code}`;
    return `${processId} ${status}${code} ${elapsedMs}ms ${label}`;
  });
  return {
    content: [{ type: "text" as const, text: lines.join("\n") || "No processes" }],
    structuredContent: { processes },
    details: {
      count: processes.length,
      processes: processes.map(({ label, ...entry }) => ({ ...entry, label: label.slice(0, 61) })),
    } satisfies ProcessDetails,
  };
}
