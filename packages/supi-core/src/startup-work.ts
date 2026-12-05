/**
 * Startup work: asynchronous `session_start` work of an extension that changes the session's tools,
 * such as an availability check that activates a tool when it succeeds. A normal session does not
 * wait for it. A child session that loads the discovered extensions (supi-agent's Ambient
 * Capability Policy) waits for it, bounded, before its first prompt, so a short run gets the same
 * tools as the session that started it.
 */

/** `pi.events` channel that carries {@link StartupWork}. */
export const STARTUP_WORK_EVENT = "supi:startup-work";

/** One piece of reported startup work. */
export interface StartupWork {
  /** Reporting extension, such as `supi-consulting`. */
  readonly source: string;
  /** Settles when the work is done; its value and rejection are ignored. */
  readonly done: Promise<unknown>;
}

interface StartupWorkEvents {
  emit(channel: string, data: unknown): void;
  on(channel: string, handler: (data: unknown) => void): () => void;
}

/** Report startup work on `pi.events`; nothing happens when no host collects it. */
export function reportStartupWork(
  events: Pick<StartupWorkEvents, "emit">,
  work: StartupWork,
): void {
  events.emit(STARTUP_WORK_EVENT, work);
}

/** Collected startup work of one child session. */
export interface StartupWorkCollector {
  /**
   * Wait until all work reported so far has settled, or `timeoutMs` passed. Returns the sources
   * still pending at the timeout.
   */
  settle(timeoutMs: number): Promise<readonly string[]>;
  /** Stop collecting. */
  dispose(): void;
}

/** Collect startup work reported on an event bus. */
export function collectStartupWork(events: Pick<StartupWorkEvents, "on">): StartupWorkCollector {
  const pending = new Map<Promise<unknown>, string>();
  const unsubscribe = events.on(STARTUP_WORK_EVENT, (data) => {
    const work = data as Partial<StartupWork> | undefined;
    if (!(work?.done instanceof Promise)) return;
    const done = work.done;
    pending.set(done, typeof work.source === "string" ? work.source : "unknown");
    const remove = () => pending.delete(done);
    done.then(remove, remove);
  });
  return {
    async settle(timeoutMs) {
      if (pending.size === 0) return [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      });
      try {
        await Promise.race([
          Promise.allSettled([...pending.keys()]).then(() => undefined),
          timedOut,
        ]);
      } finally {
        clearTimeout(timer);
      }
      return [...new Set(pending.values())];
    },
    dispose: unsubscribe,
  };
}
