import type { Processes } from "../../session.ts";
import type { ProcessDetails } from "../render.ts";

/** Confirmation, independent of how quickly Bash settles. */
export function launchResult(start: ReturnType<Processes["start"]>) {
  return {
    content: [
      {
        type: "text" as const,
        text: `${start.processId} starting (timeout=${start.timeout}s): ${start.label}`,
      },
    ],
    structuredContent: start,
    details: {
      processId: start.processId,
      status: start.status,
      timeout: start.timeout,
    } satisfies ProcessDetails,
  };
}
