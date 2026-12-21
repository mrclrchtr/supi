import type { Batch } from "./structured.ts";

/** Exit code, or a reason when Bash did not return one. Array positions are command indices. */
export type CommandStatus =
  | number
  | "rejected"
  | Extract<Batch["results"][number], { status: "failed" }>["reason"];

/** Per-extension FIFO. Ambient Agent Runs share modules, not command outcomes. */
export class BatchHistory {
  private readonly recent = new Map<string, CommandStatus[]>();

  /** Pi exposes only the nested call ID to the renderer. Never cache command text or output. */
  remember(id: string, batch: Batch): void {
    const statuses: CommandStatus[] = [];
    for (const item of batch.results) {
      statuses[item.index] =
        item.status === "executed"
          ? item.exit_code
          : item.status === "failed"
            ? item.reason
            : "rejected";
    }
    this.recent.delete(id);
    this.recent.set(id, statuses);
    if (this.recent.size > 256) {
      const oldest = this.recent.keys().next().value;
      if (oldest !== undefined) this.recent.delete(oldest);
    }
  }

  /** Restored calls and evicted batches have no individual status information. */
  get(id: string): CommandStatus[] | undefined {
    return this.recent.get(id);
  }

  /** Discard transient outcomes when leaving the session. */
  clear(): void {
    this.recent.clear();
  }
}
