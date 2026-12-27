import type { Static } from "typebox";
import type { parameters } from "./input.ts";
import type { Batch } from "./structured.ts";

/** Exit code, or a reason when Bash did not return one. Array positions are command indices. */
export type CommandStatus =
  | number
  | "rejected"
  | Extract<Batch["results"][number], { status: "failed" }>["reason"];

interface BatchEntry {
  commands: Static<typeof parameters>["commands"];
  outcomes: CommandStatus[];
}

/** Per-extension FIFO. Ambient Agent Runs share modules, not command outcomes. */
export class BatchHistory {
  private readonly recent = new Map<string, BatchEntry>();

  /** Keep the inputs for clipped previews, but never retain Bash output. */
  remember(id: string, commands: BatchEntry["commands"], batch: Batch): void {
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
    this.recent.set(id, { commands, outcomes: statuses });
    if (this.recent.size > 256) {
      const oldest = this.recent.keys().next().value;
      if (oldest !== undefined) this.recent.delete(oldest);
    }
  }

  /** Restored calls and evicted batches have no individual status information. */
  get(id: string): BatchEntry | undefined {
    return this.recent.get(id);
  }

  /** Discard transient outcomes when leaving the session. */
  clear(): void {
    this.recent.clear();
  }
}
