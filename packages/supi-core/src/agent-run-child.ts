/**
 * Agent Run child detection for extensions that serve only the user.
 *
 * An Agent Run with supi-agent's Ambient Capability Policy loads the discovered extensions into a
 * child session of the same Pi process. Pi shares an extension's modules between that child and
 * the containing session, so module-level state is shared too. An extension without value for a
 * delegated agent (user-facing UI, prompt helpers, session inspection) calls
 * {@link isAgentRunChild} first in its factory and returns early when it is true: it then neither
 * adds tools nor touches shared state from the child.
 */

/** `pi.events` channel of the synchronous child query. */
export const AGENT_RUN_CHILD_QUERY_EVENT = "supi:agent-run-child:query";

interface ChildQueryEvents {
  emit(channel: string, data: unknown): void;
  on(channel: string, handler: (data: unknown) => void): () => void;
}

/** Whether this extension instance loads inside an Agent Run child; call it in the factory. */
export function isAgentRunChild(pi: { readonly events: Pick<ChildQueryEvents, "emit"> }): boolean {
  const query = { child: false };
  // Pi's event bus calls handlers synchronously, so the answer is set when emit returns.
  pi.events.emit(AGENT_RUN_CHILD_QUERY_EVENT, query);
  return query.child;
}

/** Answer child queries on an Agent Run child's event bus, before its extensions load. */
export function answerAgentRunChildQueries(events: Pick<ChildQueryEvents, "on">): () => void {
  return events.on(AGENT_RUN_CHILD_QUERY_EVENT, (data) => {
    if (typeof data === "object" && data !== null && "child" in data) {
      (data as { child: boolean }).child = true;
    }
  });
}
