import type { ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { View } from "./session.ts";

type Completion = { launchId: string; outerId: string; view: View };

/** Join terminal results and reads with their stored outer calls before steering Pi. */
export class CompletionNotices {
  private readonly pending = new Map<string, Completion>();
  private readonly reads = new Map<string, Set<string>>();
  private wake?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly paused: () => boolean,
    private readonly send: (view: View) => void,
  ) {}

  cancel() {
    clearTimeout(this.wake);
    this.wake = undefined;
    this.pending.clear();
    this.reads.clear();
  }

  abandon(processId: string) {
    this.pending.delete(processId);
  }

  ready(completion: Completion, ctx: ExtensionContext) {
    this.pending.set(completion.view.processId, completion);
    if (ctx.isIdle()) this.scheduleWake(ctx);
  }

  /** Pi clears manual compaction after session_compact. Yield once, then recheck
   * idle so a new prompt can claim the next boundary instead. */
  scheduleWake(ctx: ExtensionContext) {
    if (this.paused() || this.wake || !this.pending.size) return;
    this.wake = setTimeout(() => {
      this.wake = undefined;
      if (!this.paused() && ctx.isIdle()) this.deliver(ctx);
    }, 0);
  }

  /** Record only terminal snapshots that survived the result hooks. */
  readResult(outerId: string, value: unknown, isError: boolean, text: unknown) {
    if (
      !value ||
      typeof value !== "object" ||
      !("processId" in value) ||
      typeof value.processId !== "string" ||
      !("status" in value)
    )
      return;
    if (isError && value.status === "succeeded") return;
    const completion = this.pending.get(value.processId);
    if (!completion || value.status !== completion.view.status) return;
    // Failed commands already set isError. A hook can replace the visible outcome
    // with a denial while explicitly preserving the original structured snapshot.
    if (typeof text !== "string" || !text.startsWith(`${value.processId} ${value.status}`)) return;
    const reads = this.reads.get(outerId) ?? new Set<string>();
    reads.add(value.processId);
    this.reads.set(outerId, reads);
  }

  /** A direct failed command is collectable. A failed enclosing script is not a receipt. */
  private reconcile(branch: SessionEntry[]) {
    const results = new Set<string>();
    for (const entry of branch) {
      if (entry.type !== "message" || entry.message.role !== "toolResult") continue;
      const { toolCallId, toolName, isError } = entry.message;
      results.add(toolCallId);
      const reads = this.reads.get(toolCallId);
      if (!reads) continue;
      if (!isError || toolName === "process_result") {
        for (const id of reads) this.pending.delete(id);
      }
      this.reads.delete(toolCallId);
    }
    return results;
  }

  /** Only a stored outer result establishes the launch, including a failed script. */
  deliver(ctx: ExtensionContext) {
    if (this.paused() || !this.pending.size) return;
    const branch = ctx.sessionManager.getBranch();
    const results = this.reconcile(branch);
    for (const { launchId, outerId, view } of this.pending.values()) {
      if (!results.has(outerId) || !branch.some((entry) => entry.id === launchId)) continue;
      this.pending.delete(view.processId);
      this.send(view);
    }
  }
}
