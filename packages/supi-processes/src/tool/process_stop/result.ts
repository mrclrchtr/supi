import type { Processes } from "../../session.ts";

/** Acknowledgement only; a stop request does not prove cancellation. */
export function stopResult(stop: ReturnType<Processes["stop"]>) {
  const action = stop.status === "stopping" ? "stop requested" : "already settled";
  return {
    content: [{ type: "text" as const, text: `${stop.processId} ${stop.status}: ${action}` }],
    structuredContent: stop,
    details: undefined,
  };
}
