import type { Batch } from "./structured.ts";

/** Exit code, or a reason when Bash did not return one. Array positions are command indices. */
export type CommandStatus =
  | number
  | "rejected"
  | Extract<Batch["results"][number], { status: "failed" }>["reason"];

const recent = new Map<string, CommandStatus[]>();

/** Pi exposes only the nested call ID to the renderer. Never cache command text or output. */
export function rememberBatch(id: string, batch: Batch): void {
  const statuses: CommandStatus[] = [];
  for (const item of batch.results) {
    statuses[item.index] =
      item.status === "executed"
        ? item.exit_code
        : item.status === "failed"
          ? item.reason
          : "rejected";
  }
  recent.delete(id);
  recent.set(id, statuses);
  if (recent.size > 256) {
    const oldest = recent.keys().next().value;
    if (oldest !== undefined) recent.delete(oldest);
  }
}

/** Restored calls and evicted batches have no individual status information. */
export function batchStatuses(id: string): CommandStatus[] | undefined {
  return recent.get(id);
}
