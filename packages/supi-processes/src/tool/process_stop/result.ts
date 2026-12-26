import type { Processes } from "../../session.ts";
import type { ProcessDetails } from "../render.ts";

/** Acknowledgement only; a stop request does not prove cancellation. */
export function stopResult(
  stop: ReturnType<Processes["stop"]>,
  presentation: ReturnType<Processes["presentation"]>,
) {
  const action = stop.status === "stopping" ? "stop requested" : "already settled";
  return {
    content: [{ type: "text" as const, text: `${stop.processId} ${stop.status}: ${action}` }],
    structuredContent: stop,
    details: { ...stop, ...presentation } satisfies ProcessDetails,
  };
}
